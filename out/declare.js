import { flatMorph, throwError } from "./util.js";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname as nodeDirname, join, resolve } from "node:path";
import { dirname, relative } from "node:path/posix";
import { discoverNativeProjects, installedNativeChecker, openNative } from "./declareNative.js";
import { isElidedNode, ShapeReferences } from "./declareShapes.js";
export const checkers = ["tsjs", "tsgo", "tsrs"];
export const sharedDeclarationFile = "~arktype.d.ts";
const maxSettlePasses = 32;
const maxShapeSettlePasses = 256;
export const maxSolutionProjects = 256;
export const realpathLongestAncestor = (path, cwd) => {
    const resolved = cwd ? resolve(cwd, path) : resolve(path);
    try {
        return realpathSync(resolved);
    }
    catch {
        // walk up to the longest existing ancestor so virtual outputs under a
        // symlinked workspace package (e.g. node_modules/@pkg/shared/dist/index.d.ts)
        // resolve to the same canonical path as packages/shared/dist/index.d.ts
    }
    const tail = [];
    let current = resolved;
    for (;;) {
        const parent = nodeDirname(current);
        if (parent === current)
            return resolved;
        tail.push(basename(current));
        current = parent;
        try {
            return join(realpathSync(current), ...tail.reverse());
        }
        catch {
            // ancestor doesn't exist yet either; keep walking up
        }
    }
};
export const canonicalConfigPath = (path, cwd) => {
    const normalized = tsPath(realpathLongestAncestor(path, cwd));
    return process.platform === "win32" || process.platform === "darwin" ?
        normalized.toLowerCase()
        : normalized;
};
// in-memory .d.ts overlay populated as upstream solution references emit, so
// downstream programs resolve them without requiring a prior `tsc -b`
export class VirtualDeclarations {
    cwd;
    files = new Map();
    dirs = new Set();
    constructor(cwd) {
        this.cwd = cwd;
    }
    addFile(fileName, content) {
        const key = canonicalConfigPath(fileName, this.cwd);
        this.files.set(key, content);
        let dir = dirname(key);
        while (dir && !this.dirs.has(dir)) {
            this.dirs.add(dir);
            const parent = dirname(dir);
            if (parent === dir)
                break;
            dir = parent;
        }
    }
    add(emittedFiles) {
        for (const fileName in emittedFiles)
            this.addFile(fileName, emittedFiles[fileName]);
    }
    get(fileName) {
        return this.files.get(canonicalConfigPath(fileName, this.cwd));
    }
    hasDir(dirName) {
        return this.dirs.has(canonicalConfigPath(dirName, this.cwd));
    }
}
export const commonDirOf = (dirs, fallback) => {
    const split = dirs.map(dir => tsPath(dir).replace(/\/+$/, "").split("/"));
    const first = split[0];
    if (!first?.length)
        return fallback;
    let common = 0;
    while (common < first.length &&
        split.every(parts => parts[common] === first[common]))
        common++;
    if (common === 0)
        return fallback;
    const joined = first.slice(0, common).join("/");
    return /^[A-Za-z]:$/.test(joined) ? `${joined}/` : joined || "/";
};
const mergeDeclarationResults = (results, diagnostics, errors, cwd) => {
    if (!results.length) {
        return {
            files: {},
            root: tsPath(cwd),
            shapes: 0,
            diagnostics: diagnostics.join(""),
            errors
        };
    }
    if (results.length === 1) {
        const [only] = results;
        return {
            ...only,
            diagnostics: [...diagnostics, only.diagnostics].join(""),
            errors: errors + only.errors
        };
    }
    const files = {};
    const emittedCanonical = new Set();
    let shapes = 0;
    for (const result of results) {
        shapes += result.shapes;
        errors += result.errors;
        if (result.diagnostics)
            diagnostics.push(result.diagnostics);
        for (const path in result.files) {
            const canonical = canonicalConfigPath(path, cwd);
            if (emittedCanonical.has(canonical)) {
                throwError(`${path} is emitted by more than one referenced project. Set a distinct outDir or declarationDir for each referenced tsconfig, or run \`ark declare --tsconfig <path>\` for one project at a time.`);
            }
            emittedCanonical.add(canonical);
            files[path] = result.files[path];
        }
    }
    return {
        files,
        root: commonDirOf(results.map(r => r.root), tsPath(cwd)),
        shapes,
        diagnostics: diagnostics.join(""),
        errors
    };
};
const referencePathsOf = (ts, parsed) => (parsed.projectReferences ?? []).map(reference => /\.json$/i.test(reference.path) ?
    reference.path
    : ts.resolveProjectReferencePath(reference));
const addOverlayForProject = (overlay, result, frontend, sourceRoot, cwd) => {
    overlay.add(result.files);
    // when a downstream composite project imports a referenced project's source
    // file, TypeScript redirects it to the output .d.ts but resolves relative
    // imports inside that .d.ts (like `./~arktype.js`) from the upstream source
    // rootDir; expose the virtual ~arktype.d.ts there too so it resolves cleanly
    const sharedText = result.files[frontend.sharedPath];
    if (sharedText !== undefined && sourceRoot) {
        const sourceSharedPath = `${tsPath(sourceRoot)}/${sharedDeclarationFile}`;
        if (canonicalConfigPath(sourceSharedPath, cwd) !==
            canonicalConfigPath(frontend.sharedPath, cwd))
            overlay.addFile(sourceSharedPath, sharedText);
    }
};
export const sourceRootOf = (configPath, emitted, options) => options.rootDir ??
    (options.composite ?
        dirname(tsPath(configPath))
        : commonDirOf(emitted.map(file => dirname(tsPath(file.fileName))), dirname(tsPath(configPath))));
const emitDeclarationsJs = (cwd, tsconfig) => {
    const ts = loadTypeScript(cwd);
    const entryDiagnostics = [];
    const entry = parseConfig(ts, cwd, tsconfig, entryDiagnostics);
    if (entry.fileNames.length || !entry.projectReferences?.length) {
        const frontend = openParsedJs(ts, cwd, entry, entryDiagnostics);
        return declareWith(frontend, cwd);
    }
    // solution-style tsconfig: discover referenced projects in dependency-first
    // topological order (post-order DFS), keeping cycle, diamond and max-project guards
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const diagnostics = [];
    let errors = 0;
    let discovered = 0;
    const visit = (configPath, preparsed, preparsedDiagnostics) => {
        const key = canonicalConfigPath(configPath, cwd);
        if (visited.has(key) || visiting.has(key))
            return;
        if (discovered >= maxSolutionProjects) {
            throwError(`Exceeded ${maxSolutionProjects} referenced projects while traversing project references. Run \`ark declare --tsconfig <path>\` for a single project.`);
        }
        discovered++;
        const localDiagnostics = preparsedDiagnostics ?? [];
        const parsed = preparsed ?? parseConfig(ts, cwd, configPath, localDiagnostics);
        const resolvedKey = canonicalConfigPath(parsed.options.configFilePath, cwd);
        if (visited.has(resolvedKey) || visiting.has(resolvedKey))
            return;
        visiting.add(key);
        visiting.add(resolvedKey);
        for (const ref of referencePathsOf(ts, parsed))
            visit(ref);
        visiting.delete(key);
        visiting.delete(resolvedKey);
        visited.add(key);
        visited.add(resolvedKey);
        if (parsed.fileNames.length)
            ordered.push({ parsed, diagnostics: localDiagnostics });
        else if (localDiagnostics.length) {
            diagnostics.push(formatDiagnostics(ts, localDiagnostics, cwd));
            errors += localDiagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length;
        }
    };
    visit(entry.options.configFilePath, entry, entryDiagnostics);
    const overlay = new VirtualDeclarations(cwd);
    const results = [];
    for (const { parsed, diagnostics: localDiagnostics } of ordered) {
        const frontend = openParsedJs(ts, cwd, parsed, localDiagnostics, overlay);
        const result = declareWith(frontend, cwd);
        addOverlayForProject(overlay, result, frontend, sourceRootOf(frontend.configPath, frontend.emitted, parsed.options), cwd);
        results.push(result);
    }
    return mergeDeclarationResults(results, diagnostics, errors, cwd);
};
export const emitDeclarations = (opts) => {
    const cwd = resolve(opts?.cwd ?? ".");
    const checker = opts?.checker ?? defaultCheckerOf(cwd);
    if (checker === "tsjs")
        return emitDeclarationsJs(cwd, opts?.tsconfig);
    const entry = openNative(cwd, checker, opts?.tsconfig);
    if (!("references" in entry)) {
        try {
            return declareWith(entry, cwd);
        }
        finally {
            entry.dispose?.();
        }
    }
    const discovered = discoverNativeProjects(cwd, checker, entry);
    const overlay = new VirtualDeclarations(cwd);
    const results = [];
    for (const configPath of discovered.ordered) {
        const opened = openNative(cwd, checker, configPath, overlay);
        if ("references" in opened)
            continue;
        try {
            const result = declareWith(opened, cwd);
            addOverlayForProject(overlay, result, opened, opened.sourceRoot, cwd);
            results.push(result);
        }
        finally {
            opened.dispose?.();
        }
    }
    return mergeDeclarationResults(results, discovered.diagnostics, discovered.errors, cwd);
};
// TypeScript 5.5 to 6 where it's installed as `typescript`, TypeScript 7's
// native API where it is instead, and TypeScript 6 installed beside it otherwise
export const defaultCheckerOf = (cwd) => {
    const version = typeScriptVersionOf(cwd);
    if (version && jsVersion.test(version))
        return "tsjs";
    return installedNativeChecker(cwd) ?? "tsjs";
};
const typeScriptVersionOf = (cwd) => {
    for (const from of [join(cwd, "package.json"), import.meta.url]) {
        try {
            return createRequire(from)("typescript/package.json").version;
        }
        catch {
            // not installed where it looks, so the next place is read
        }
    }
};
const jsVersion = /^(?:5\.(?:[5-9]|\d{2,})|6)\./;
const declareWith = (frontend, cwd) => {
    const { ts, program, emitted, root, sharedPath, declarationPathByFile } = frontend;
    const printer = new ShapePrinter(ts, program, root, sharedPath, declarationPathByFile);
    const inferredByNode = inferredOf(ts, printer.checker, emitted);
    const inferred = [...inferredByNode.values()];
    printer.nameAll(inferred);
    let shapes = printer.settle(inferred);
    const references = new ShapeReferences(ts, program, printer, frontend.resolveModule);
    let elided = [];
    let files = {};
    const elidedMessageOf = (fileName, name) => writeElidedMessage(relative(tsPath(cwd), tsPath(fileName)), name);
    // a shape only a library's type holds, like a morph's input, is named once
    // a declaration reaches it, so the modules are emitted again to read its name
    let isSettled = false;
    for (let pass = 0; pass < maxSettlePasses; pass++) {
        elided = [];
        files = frontend.emitModules({
            inferredByNode,
            retype: (inferred, declared, source, isAnyElided) => retypeOf({
                printer,
                references,
                inferred,
                declared,
                source,
                isAnyElided
            }),
            onElided: (fileName, name) => elided.push(elidedMessageOf(fileName, name))
        });
        if (!printer.nameReached()) {
            isSettled = true;
            break;
        }
        shapes = printer.settle(inferred);
    }
    if (!isSettled) {
        throwError(`Declarations in ${frontend.configPath} did not settle after ${maxSettlePasses} passes. Annotate recursive or deeply nested exported Types.`);
    }
    if (shapes.length) {
        files[sharedPath] =
            `// the shapes of this build's Types, Scopes and Modules\n${shapes.join("\n")}\n`;
    }
    const finished = frontend.finish();
    for (const { fileName, name } of finished.elided ?? []) {
        const message = elidedMessageOf(fileName, name);
        if (!elided.includes(message))
            elided.push(message);
    }
    return {
        files,
        root,
        shapes: shapes.length,
        diagnostics: finished.diagnostics + elided.map(message => `${message}\n`).join(""),
        errors: finished.errors
    };
};
// a declaration that can't be printed whole keeps what tsc wrote, but for
// each shape in it the build names
const retypeOf = ({ printer, references, inferred, declared, source, isAnyElided }) => {
    const { printed } = inferred;
    if (inferred.isHolding && printed !== undefined)
        return { printed };
    if (!declared || !printer.enter(source.fileName))
        return;
    const byNode = references.in({
        node: declared,
        type: inferred.type,
        key: inferred.key,
        source,
        isAnyElided
    });
    printer.leave();
    return { printed, byNode, unnamedCycles: references.unnamedCycles };
};
const createOverlayHost = (ts, options, overlay) => {
    const host = ts.createCompilerHost(options);
    if (!overlay.files.size)
        return host;
    const baseFileExists = host.fileExists.bind(host);
    const baseReadFile = host.readFile.bind(host);
    const baseGetSourceFile = host.getSourceFile.bind(host);
    const baseGetSourceFileByPath = host.getSourceFileByPath?.bind(host);
    const baseDirectoryExists = host.directoryExists?.bind(host);
    const baseRealpath = host.realpath?.bind(host);
    host.fileExists = fileName => overlay.get(fileName) !== undefined || baseFileExists(fileName);
    host.readFile = fileName => overlay.get(fileName) ?? baseReadFile(fileName);
    host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
        const content = overlay.get(fileName);
        if (content !== undefined)
            return ts.createSourceFile(fileName, content, languageVersionOrOptions);
        return baseGetSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
    };
    if (baseGetSourceFileByPath) {
        host.getSourceFileByPath = (fileName, path, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
            const content = overlay.get(fileName) ?? overlay.get(path);
            if (content !== undefined)
                return ts.createSourceFile(fileName, content, languageVersionOrOptions);
            return baseGetSourceFileByPath(fileName, path, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
        };
    }
    if (baseDirectoryExists) {
        host.directoryExists = dirName => overlay.hasDir(dirName) || baseDirectoryExists(dirName);
    }
    if (baseRealpath) {
        host.realpath = path => overlay.get(path) !== undefined || overlay.hasDir(path) ?
            tsPath(realpathLongestAncestor(path, overlay.cwd))
            : baseRealpath(path);
    }
    return host;
};
const openParsedJs = (ts, cwd, parsed, diagnostics, overlay) => {
    const configPath = parsed.options.configFilePath;
    const config = {
        ...parsed,
        options: {
            ...parsed.options,
            noEmit: false,
            declaration: true,
            emitDeclarationOnly: true
        }
    };
    const program = ts.createProgram({
        rootNames: config.fileNames,
        options: config.options,
        ...(overlay?.files.size && {
            host: createOverlayHost(ts, config.options, overlay)
        }),
        ...(config.projectReferences && {
            projectReferences: config.projectReferences
        })
    });
    const canonical = (path) => {
        const normalized = path.split("\\").join("/");
        return ts.sys.useCaseSensitiveFileNames ?
            normalized
            : normalized.toLowerCase();
    };
    const referencedFiles = referencedFilesOf(ts, config.projectReferences, canonical);
    const emitted = emittedFilesOf(program, referencedFiles, canonical);
    const layout = layoutOf(ts, config, emitted);
    let emitDiagnostics = [];
    return {
        configPath,
        ts,
        program,
        emitted,
        ...layout,
        emitModules: emit => {
            emitDiagnostics = [];
            const redeclared = new Set();
            const transformed = new Map();
            return emitModules(ts, program, emitted, redeclarationOf(ts, emit, redeclared, transformed), emitDiagnostics, redeclared, transformed, layout.declarationPathByFile);
        },
        finish: () => {
            diagnostics.push(...emitDiagnostics, 
            // a dependency's diagnostics are left to its own build
            ...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...emitted.flatMap(file => [
                ...program.getSyntacticDiagnostics(file),
                ...program.getSemanticDiagnostics(file)
            ]));
            return {
                diagnostics: formatDiagnostics(ts, diagnostics, cwd),
                errors: diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length
            };
        }
    };
};
// TypeScript 6 writes `any` for the cycle and reports nothing, so this is the
// only word of it
export const writeElidedMessage = (file, name) => `${file}: warning: ${name} is declared with any where its type refers to itself, which TypeScript can't write. Bind the Type, Scope or Module it holds to a top-level const, export each class its definition names, or annotate ${name}.`;
export const tsPath = (path) => path.split("\\").join("/");
export const writeNoTsconfigMessage = (cwd) => `No tsconfig.json is in ${cwd} or a directory above it. Create ${join(cwd, "tsconfig.json")}, as { "compilerOptions": { "rootDir": "src", "outDir": "dist" }, "include": ["src"] }, or name the one tsc builds with as --tsconfig, or as "tsconfig" in ark.json.`;
export const writeSharedCollisionMessage = (file) => `${file} would be declared at ${sharedDeclarationFile}, which holds the shapes of the build's Types. Rename ${file}.`;
// a driver that can't tell a build from a rebuild can't declare
export const refuseDeclare = (opts, name) => {
    if (opts && "declare" in opts && opts.declare)
        throwError(writeDeclareFrameworkMessage(name));
};
export const writeDeclareFrameworkMessage = (name) => `declare: true needs a bundler that tells a plugin whether its build watches or serves, which ${name} doesn't, so run ark declare after building instead`;
export const writeDeclaredOutsideMessage = (path, root) => `${path} is declared outside ${root}, where the bundle can't hold it, so set rootDir to a directory holding every module the tsconfig emits`;
// a TypeScript 7 project installs TypeScript 6 as `typescript-6`
export const loadTypeScript = (cwd) => {
    for (const from of [join(cwd, "package.json"), import.meta.url]) {
        const require = createRequire(from);
        for (const name of ["typescript", "typescript-6"]) {
            let candidate;
            try {
                candidate = require(name);
            }
            catch {
                continue;
            }
            if (/^(?:5\.(?:[5-9]|\d{2,})|6)\./.test(candidate?.version ?? ""))
                return candidate;
        }
    }
    return throwError("ark declare and ark emit read the compiler API of TypeScript 5.5 to 6. Install `typescript`, or beside TypeScript 7, `typescript-6` as an alias: `npm i -D typescript-6@npm:typescript@6`");
};
export const parseConfig = (ts, cwd, tsconfig, diagnostics) => {
    const configPath = tsconfig ?
        resolve(cwd, tsconfig)
        : (ts.findConfigFile(cwd, ts.sys.fileExists) ??
            throwError(writeNoTsconfigMessage(cwd)));
    const config = ts.getParsedCommandLineOfConfigFile(configPath, undefined, {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: d => diagnostics.push(d)
    });
    if (!config)
        return throwError(formatDiagnostics(ts, diagnostics, cwd));
    diagnostics.push(...config.errors);
    return config;
};
export const formatDiagnostics = (ts, diagnostics, cwd) => ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: path => path,
    getCurrentDirectory: () => cwd,
    getNewLine: () => "\n"
});
const referencedFilesOf = (ts, references, canonical) => {
    if (!references?.length)
        return;
    const visited = new Set();
    const files = new Set();
    const visit = (refs) => {
        for (const ref of refs) {
            const refConfigPath = /\.json$/i.test(ref.path) ? ref.path : join(ref.path, "tsconfig.json");
            const key = canonical(refConfigPath);
            if (visited.has(key))
                continue;
            visited.add(key);
            const read = ts.readConfigFile(refConfigPath, ts.sys.readFile);
            if (read.error || !read.config)
                continue;
            const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, nodeDirname(refConfigPath), undefined, refConfigPath);
            for (const fileName of parsed.fileNames)
                files.add(canonical(fileName));
            if (parsed.projectReferences?.length)
                visit(parsed.projectReferences);
        }
    };
    visit(references);
    return files.size ? files : undefined;
};
export const emittedFilesOf = (program, referencedFiles, canonical = path => path) => program
    .getSourceFiles()
    .filter(file => !file.isDeclarationFile &&
    !program.isSourceFileFromExternalLibrary(file) &&
    /\.[cm]?[jt]sx?$/.test(file.fileName) &&
    (!referencedFiles || !referencedFiles.has(canonical(file.fileName))))
    .sort((l, r) => (l.fileName < r.fileName ? -1 : 1));
// TS2742 / TS2883 report that tsc's own inferred type would reference a
// non-portable module (such as an upstream package's ~arktype.d.ts);
// declarations rewritten whole by redeclarationOf no longer hold that reference
const isSupersededPortabilityDiagnostic = (diagnostic, redeclared) => {
    if ((diagnostic.code !== 2742 && diagnostic.code !== 2883) ||
        !diagnostic.file ||
        diagnostic.start === undefined)
        return false;
    const fileName = diagnostic.file.fileName;
    const start = diagnostic.start;
    for (const inferred of redeclared) {
        if (inferred.fileName === fileName &&
            inferred.namePos <= start &&
            start < inferred.nameEnd)
            return true;
    }
    return false;
};
// emitting each module checks only what it reads, not every module
const emitModules = (ts, program, emitted, redeclaration, diagnostics, redeclared, transformed, declarationPathByFile) => {
    const files = {};
    let printer;
    for (const file of emitted) {
        let wrote = false;
        const result = program.emit(file, (fileName, text) => {
            if (/\.d\.[cm]?ts(?:\.map)?$/.test(fileName)) {
                files[fileName] = text;
                wrote = true;
            }
        }, undefined, true, { afterDeclarations: [redeclaration] });
        const remaining = result.diagnostics.filter(diagnostic => !isSupersededPortabilityDiagnostic(diagnostic, redeclared));
        diagnostics.push(...remaining);
        // if tsc skipped writing the .d.ts solely because of a superseded TS2742/TS2883,
        // print the rewritten declaration AST produced by redeclarationOf directly
        if (!wrote && !remaining.length) {
            const declarationPath = declarationPathByFile[file.fileName];
            const redeclaredFile = transformed.get(file.fileName);
            if (declarationPath && redeclaredFile) {
                printer ??= ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
                files[declarationPath] = printer.printFile(redeclaredFile);
            }
        }
    }
    return files;
};
const layoutOf = (ts, config, emitted) => {
    // TypeScript 5 lays declarations out from the directory its emitted files share
    const commandLine = {
        ...config,
        fileNames: emitted.map(file => file.fileName)
    };
    const { options } = config;
    const root = options.declarationDir ??
        options.outDir ??
        options.rootDir ??
        dirname(options.configFilePath);
    const sharedPath = `${root}/${sharedDeclarationFile}`;
    const canonical = (path) => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();
    const declarationPathByFile = {};
    for (const { fileName } of emitted) {
        const path = ts
            .getOutputFileNames(commandLine, fileName, !ts.sys.useCaseSensitiveFileNames)
            .find(output => /\.d\.[cm]?ts$/.test(output));
        if (path && canonical(path) === canonical(sharedPath))
            throwError(writeSharedCollisionMessage(fileName));
        declarationPathByFile[fileName] = path;
    }
    return { root, sharedPath, declarationPathByFile };
};
const specifierBetween = (fromDir, declarationPath) => {
    const specifier = relative(fromDir.split("\\").join("/"), declarationPath.split("\\").join("/")).replace(/\.d\.([cm]?)ts$/, ".$1js");
    return /^\.\.?(?:\/|$)/.test(specifier) ? specifier : `./${specifier}`;
};
const inferredOf = (ts, checker, emitted) => {
    const inferredByNode = new Map();
    for (const source of emitted) {
        const { fileName, statements } = source;
        const add = (node, nameNode, key, type, isAliasing) => inferredByNode.set(node, {
            key,
            type,
            fileName,
            pos: node.pos,
            end: node.end,
            namePos: nameNode.getStart(source),
            nameEnd: nameNode.end,
            isAliasing
        });
        // e.g. each of `const { user, group } = scope({ ... }).export()`
        const addBound = (node, isAliasing) => {
            if (ts.isIdentifier(node.name)) {
                add(node, node.name, node.name.text, checker.getTypeOfSymbol(checker.getSymbolAtLocation(node.name)), isAliasing);
            }
            else {
                for (const element of node.name.elements)
                    if (ts.isBindingElement(element))
                        addBound(element, isAliasing);
            }
        };
        // an overloaded function's implementation is never emitted to .d.ts
        const overloadedFunctions = new Set();
        for (const statement of statements) {
            if (ts.isFunctionDeclaration(statement) &&
                !statement.body &&
                statement.name)
                overloadedFunctions.add(statement.name.text);
        }
        for (const statement of statements) {
            if (ts.isVariableStatement(statement)) {
                for (const declaration of statement.declarationList.declarations) {
                    // an annotation is declared as written
                    if (declaration.type)
                        continue;
                    addBound(declaration, !!declaration.initializer &&
                        ts.isIdentifier(declaration.initializer));
                }
            }
            else if (ts.isFunctionDeclaration(statement)) {
                // its return type, as its parameters are annotated
                const signature = statement.name &&
                    statement.body &&
                    !statement.type &&
                    !overloadedFunctions.has(statement.name.text) &&
                    checker.getSignatureFromDeclaration(statement);
                if (signature) {
                    add(statement, statement.name, statement.name.text, checker.getReturnTypeOfSignature(signature), true);
                }
            }
            else if (ts.isExportAssignment(statement) &&
                !statement.isExportEquals &&
                !ts.isIdentifier(statement.expression)) {
                add(statement, statement, "default", checker.getTypeAtLocation(statement.expression), false);
            }
        }
    }
    return inferredByNode;
};
const arkReferenceOf = (ts, checker, t) => {
    const file = t.symbol?.declarations?.[0]?.getSourceFile();
    if (!file ||
        !(t.flags & ts.TypeFlags.Object) ||
        !(t.objectFlags & ts.ObjectFlags.Reference))
        return;
    const module = arkDeclaration.exec(file.fileName)?.[1];
    const name = module?.startsWith("variants") ? "Type"
        : module === "scope" ? "Scope"
            : module === "module" ? "Module"
                : undefined;
    if (name !== t.symbol.name)
        return;
    const args = checker
        .getTypeArguments(t)
        .slice(0, t.target.typeParameters?.length);
    // an empty $ is Type's default, so it's left out
    return (name === "Type" &&
        !checker.getPropertiesOfType(args[1]).length &&
        !checker.getIndexInfosOfType(args[1]).length) ?
        { name, args: [args[0]] }
        : { name, args: [...args] };
};
const arkDeclaration = /[/\\](?:arktype|ark[/\\]type)[/\\](?:out[/\\])?(variants[/\\]\w+|scope|module)\.(?:d\.)?ts$/;
const redeclarationOf = (ts, { inferredByNode, retype, onElided }, redeclared, transformed) => {
    // tsc declares a destructured name or `export default <expression>` as a
    // const of its own, which only its name ties to its source
    const boundByFile = new Map();
    const defaultByFile = new Map();
    for (const [node, inferred] of inferredByNode) {
        const file = node.getSourceFile();
        if (ts.isExportAssignment(node))
            defaultByFile.set(file, inferred);
        else if (ts.isBindingElement(node)) {
            if (!boundByFile.has(file))
                boundByFile.set(file, {});
            boundByFile.get(file)[inferred.key] = inferred;
        }
    }
    return ctx => node => {
        if (!ts.isSourceFile(node))
            return node;
        const source = ts.getOriginalNode(node);
        const exported = node.statements.find(ts.isExportAssignment)?.expression;
        const defaultName = exported && ts.isIdentifier(exported) && exported.text;
        const typeOf = (declared, name) => {
            const original = ts.getOriginalNode(declared);
            const inferred = original !== declared ? inferredByNode.get(original)
                : !name ? undefined
                    : name === defaultName ?
                        (defaultByFile.get(source) ?? boundByFile.get(source)?.[name])
                        : boundByFile.get(source)?.[name];
            if (!inferred)
                return;
            const retyped = retype(inferred, declared.type, source);
            if (!retyped)
                return;
            const printed = retyped.printed === undefined ?
                undefined
                : ctx.factory.createTypeReferenceNode(retyped.printed);
            if (!retyped.byNode) {
                if (printed)
                    redeclared?.add(inferred);
                return printed;
            }
            const { byNode } = retyped;
            const visit = (node) => {
                const reference = byNode.get(node);
                return reference === undefined ?
                    ts.visitEachChild(node, visit, ctx)
                    : ctx.factory.createTypeReferenceNode(reference);
            };
            const named = byNode.size ? visit(declared.type) : undefined;
            // a cycle no shape names is declared as printed, where it could be
            const result = printed && holdsElided(ts, named ?? declared.type) ? printed : named;
            if (result === printed && printed)
                redeclared?.add(inferred);
            return result;
        };
        const redeclare = (declaration) => {
            const type = typeOf(declaration, ts.isIdentifier(declaration.name) && declaration.name.text);
            return type ?
                ctx.factory.updateVariableDeclaration(declaration, declaration.name, declaration.exclamationToken, type, declaration.initializer)
                : declaration;
        };
        const statements = node.statements.map(statement => {
            if (ts.isVariableStatement(statement)) {
                return ctx.factory.updateVariableStatement(statement, statement.modifiers, ctx.factory.updateVariableDeclarationList(statement.declarationList, statement.declarationList.declarations.map(redeclare)));
            }
            const type = ts.isFunctionDeclaration(statement) && typeOf(statement);
            return type ?
                ctx.factory.updateFunctionDeclaration(statement, statement.modifiers, statement.asteriskToken, statement.name, statement.typeParameters, statement.parameters, type, statement.body)
                : statement;
        });
        for (const statement of statements) {
            for (const name of elidedIn(ts, statement))
                onElided(source.fileName, name);
        }
        const updated = ctx.factory.updateSourceFile(node, statements);
        transformed?.set(source.fileName, updated);
        return updated;
    };
};
// whether TypeScript wrote `/*elided*/ any` for a cycle in it
const holdsElided = (ts, node) => isElidedNode(ts, node) ||
    !!ts.forEachChild(node, child => holdsElided(ts, child) || undefined);
const elidedIn = (ts, statement) => {
    const declarations = ts.isVariableStatement(statement) ?
        [...statement.declarationList.declarations]
        : [statement];
    return declarations
        .filter(declaration => holdsElided(ts, declaration))
        .map(declaration => {
        const name = ts.getNameOfDeclaration(declaration);
        return name && ts.isIdentifier(name) ? name.text : "a declaration";
    });
};
class ShapePrinter {
    ts;
    checker;
    root;
    sharedPath;
    declarationPathByFile;
    shapeFlags;
    intrinsicFlags;
    isExact;
    shapeNames = new Map();
    takenNames = new Set();
    refused = new Set();
    // each type a scope names, by its alias
    aliases = new Map();
    // the shapes this pass reached that the next names
    unnamed = new Map();
    // where a scope's alias or a Type's input or output asks for its name
    reached = this.unnamed;
    inferred = [];
    // each Type's input and output where its shape isn't both, found once a
    // declaration holds a shape without a name
    sideNames;
    // the shape each was distilled from
    sideBases = new Map();
    // each object shape's text by its name
    textsByName = new Map();
    // while one of them is printed, the name of each shape its Type's holds by
    // its text, as its own copy of one has the same
    heldByText;
    keysByPrinting = new Map();
    // the directory of the declaration file being printed
    fromDir;
    // the shared file's specifier from a module's declaration, unset in the shared file
    shared;
    // how many Types, Scopes and Modules hold what's being printed
    arkDepth = 0;
    // whether the type being printed reads a Type, Scope or Module
    isHolding = false;
    cycleCount = 0;
    // set by a type no pass can print, which ends its print
    isFailed = false;
    constructor(ts, program, root, sharedPath, declarationPathByFile) {
        this.ts = ts;
        this.checker = program.getTypeChecker();
        this.root = root;
        this.sharedPath = sharedPath;
        this.declarationPathByFile = declarationPathByFile;
        this.fromDir = root;
        // specifiers are relative to the shared file, so these can't print in place
        this.shapeFlags =
            ts.TypeFlags.Object |
                ts.TypeFlags.Union |
                ts.TypeFlags.Intersection |
                ts.TypeFlags.EnumLiteral;
        this.intrinsicFlags =
            ts.TypeFlags.Any |
                ts.TypeFlags.Unknown |
                ts.TypeFlags.String |
                ts.TypeFlags.Number |
                ts.TypeFlags.Boolean |
                ts.TypeFlags.BooleanLiteral |
                ts.TypeFlags.BigInt |
                ts.TypeFlags.ESSymbol |
                ts.TypeFlags.Void |
                ts.TypeFlags.Undefined |
                ts.TypeFlags.Null |
                ts.TypeFlags.Never |
                ts.TypeFlags.NonPrimitive;
        this.isExact = !!program.getCompilerOptions().exactOptionalPropertyTypes;
    }
    name(t, candidate) {
        if (this.shapeNames.has(t) ||
            this.refused.has(t) ||
            !(t.flags & this.shapeFlags))
            return false;
        const base = shapeNameOf(candidate);
        let shape = base;
        for (let i = 2; this.takenNames.has(shape); i++)
            shape = `${base}$${i}`;
        this.takenNames.add(shape);
        this.shapeNames.set(t, shape);
        return true;
    }
    // a Type, Scope or Module bound to a const names its shapes for the const
    nameAll(inferred) {
        this.inferred = inferred;
        for (const isAliasing of [false, true]) {
            for (const { key, type, isAliasing: isAlias } of inferred) {
                const reference = isAlias === isAliasing && arkReferenceOf(this.ts, this.checker, type);
                if (!reference)
                    continue;
                for (const [i, arg] of reference.args.entries())
                    this.name(arg, argKeyOf(reference, key, i));
            }
        }
    }
    // each pass names the shapes it reached, leaving what can't print to tsc
    settle(inferred) {
        // a cycle is named for its alias, which this pass finds in each scope
        for (const declaration of inferred)
            this.printInferred(declaration);
        let shapes = [];
        let isSettled = false;
        const maxPasses = Math.max(maxShapeSettlePasses, this.shapeNames.size * 4);
        for (let pass = 0; pass < maxPasses; pass++) {
            shapes = [];
            this.unnamed.clear();
            const unprintable = [];
            for (const [t, name] of this.shapeNames) {
                this.isFailed = false;
                const base = this.sideBases.get(t);
                this.heldByText = base && this.namesHeldBy(base);
                const printed = this.printShape(t, name);
                this.heldByText = undefined;
                if (printed === undefined)
                    unprintable.push(t);
                else {
                    shapes.push(`export type ${name} = ${printed};`);
                    this.textsByName.set(name, unindented(printed));
                }
            }
            for (const declaration of inferred)
                this.printInferred(declaration);
            let isNamed = false;
            for (const [t, key] of this.unnamed)
                isNamed = this.name(t, key) || isNamed;
            if (isNamed)
                continue;
            for (const t of unprintable) {
                this.shapeNames.delete(t);
                this.refused.add(t);
            }
            if (!unprintable.length) {
                isSettled = true;
                break;
            }
        }
        if (!isSettled) {
            throwError(`Declaration shapes in ${this.root} (${this.shapeNames.size} shapes) did not settle after ${maxPasses} passes. Annotate recursive or deeply nested exported Types.`);
        }
        return shapes;
    }
    printInferred(inferred) {
        if (inferred.isRefused || !this.enter(inferred.fileName))
            return;
        this.isHolding = false;
        this.isFailed = false;
        // what it reaches is named only if its declaration is the one printed here
        const reached = (this.reached = new Map());
        inferred.printed = this.print(inferred.type, 0, inferred.key);
        inferred.isHolding = this.isHolding;
        if (this.isFailed)
            inferred.isRefused = true;
        else if (this.isHolding) {
            for (const [t, name] of reached)
                if (!this.unnamed.has(t))
                    this.unnamed.set(t, name);
        }
        this.reached = this.unnamed;
        this.leave();
    }
    // prints from a module's declaration until it's left
    enter(fileName) {
        const path = this.declarationPathByFile[fileName];
        if (!path)
            return false;
        this.fromDir = dirname(path);
        this.shared = specifierBetween(this.fromDir, this.sharedPath);
        return true;
    }
    leave() {
        this.fromDir = this.root;
        this.shared = undefined;
    }
    // names the shapes the modules' declarations reached as they were emitted
    nameReached() {
        let isNamed = false;
        for (const [t, key] of this.unnamed)
            isNamed = this.name(t, key) || isNamed;
        this.unnamed.clear();
        return isNamed;
    }
    print(t, depth, key = "Cycle") {
        const shape = this.shapeNames.get(t);
        if (shape !== undefined) {
            return this.shared ?
                `import(${JSON.stringify(this.shared)}).${shape}`
                : shape;
        }
        if (this.shared !== undefined && !this.arkDepth)
            this.reach(t);
        const printed = this.printShape(t, key, depth);
        return ((printed !== undefined && this.heldByText?.get(unindented(printed))) ||
            printed);
    }
    namesHeldBy(t) {
        const { checker } = this;
        const heldByText = new Map();
        const seen = new Set();
        const add = (held) => {
            if (seen.has(held) || seen.size > maxHeld)
                return;
            seen.add(held);
            const name = this.shapeNames.get(held);
            const text = name === undefined ? undefined : this.textsByName.get(name);
            if (text?.startsWith("{\n") && !heldByText.has(text))
                heldByText.set(text, name);
            if (held.isUnionOrIntersection()) {
                for (const member of held.types)
                    add(member);
                return;
            }
            if (!(held.flags & this.ts.TypeFlags.Object))
                return;
            const { objectFlags } = held;
            // an array's element, or the output of a morph's `To`
            if (objectFlags & this.ts.ObjectFlags.Reference) {
                for (const arg of checker.getTypeArguments(held))
                    add(arg);
            }
            else if (objectFlags &
                (this.ts.ObjectFlags.Anonymous | this.ts.ObjectFlags.Mapped)) {
                for (const property of checker.getPropertiesOfType(held))
                    add(checker.getTypeOfSymbol(property));
                // a morph, as `(In: input) => To<output>`
                for (const signature of held.getCallSignatures()) {
                    for (const parameter of signature.parameters)
                        add(checker.getTypeOfSymbol(parameter));
                    add(checker.getReturnTypeOfSignature(signature));
                }
            }
        };
        add(t);
        return heldByText;
    }
    referenceTo(t) {
        if (!this.isDistinct(t))
            return;
        const shape = this.shapeNames.get(t);
        if (shape === undefined)
            this.reach(t);
        else
            return `import(${JSON.stringify(this.shared)}).${shape}`;
    }
    // asks the next pass to name a scope's alias or a Type's input or output
    reach(t) {
        if (this.reached.has(t) || this.refused.has(t) || !this.isDistinct(t))
            return;
        const name = this.aliases.get(t) ?? this.sides().get(t);
        if (name !== undefined)
            this.reached.set(t, name);
    }
    // whether a type is one definition's alone, so that being it is having come
    // from that definition. A literal union or a global like Date is the same
    // type wherever it's written, whatever wrote it
    isDistinct(t, depth = 0) {
        const { ts, checker } = this;
        // an array can hold itself without end, as `[[[...]]]`
        if (depth > maxNesting)
            return false;
        if (t.isUnionOrIntersection())
            return t.types.some(member => this.isDistinct(member, depth + 1));
        if (!(t.flags & ts.TypeFlags.Object))
            return false;
        if (checker.isArrayType(t) || checker.isTupleType(t)) {
            return checker
                .getTypeArguments(t)
                .some(element => this.isDistinct(element, depth + 1));
        }
        return (!!(t.objectFlags &
            (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped)) &&
            !t.getCallSignatures().length &&
            !t.getConstructSignatures().length &&
            checker.getPropertiesOfType(t).length > 0);
    }
    sides() {
        if (this.sideNames)
            return this.sideNames;
        const { checker } = this;
        const sideNames = (this.sideNames = new Map());
        const add = (held, key) => {
            const reference = arkReferenceOf(this.ts, checker, held);
            if (reference?.name === "Module") {
                for (const alias of checker.getPropertiesOfType(held))
                    add(checker.getTypeOfSymbol(alias), alias.name);
            }
            if (reference?.name !== "Type")
                return;
            const t = reference.args[0];
            const name = this.shapeNames.get(t) ?? this.aliases.get(t) ?? key;
            for (const [property, side] of [
                ["inferIn", "In"],
                ["infer", "Out"]
            ]) {
                const symbol = checker.getPropertyOfType(held, property);
                const distilled = symbol && checker.getTypeOfSymbol(symbol);
                if (distilled &&
                    distilled !== t &&
                    !this.shapeNames.has(distilled) &&
                    !sideNames.has(distilled) &&
                    this.isDistinct(distilled)) {
                    sideNames.set(distilled, `${name}${side}`);
                    this.sideBases.set(distilled, t);
                }
            }
        };
        for (const isAliasing of [false, true]) {
            for (const { key, type, isAliasing: isAlias } of this.inferred)
                if (isAlias === isAliasing)
                    add(type, key);
        }
        return sideNames;
    }
    printHeld(t, key) {
        if (!arkReferenceOf(this.ts, this.checker, t))
            return;
        this.isFailed = false;
        const printed = this.print(t, 0, key);
        return this.isFailed ? undefined : printed;
    }
    printShape(t, key, depth = 0) {
        if (this.isFailed)
            return;
        if (this.keysByPrinting.has(t)) {
            this.cycleCount++;
            this.nameCycle(t);
            return;
        }
        // a type that expands as it's printed is left to TypeScript
        if (this.keysByPrinting.size > maxNesting) {
            this.isFailed = true;
            return;
        }
        this.keysByPrinting.set(t, key);
        const cycleCount = this.cycleCount;
        const printed = this.printStructure(t, depth, key);
        this.keysByPrinting.delete(t);
        // naming a cycle can't print what failed without reaching one
        if (printed === undefined && cycleCount === this.cycleCount)
            this.isFailed = true;
        return printed;
    }
    // a cycle is named for each alias on it, or else for the key it recurs at
    nameCycle(t) {
        let isOnCycle = false;
        let isAliased = false;
        for (const member of this.keysByPrinting.keys()) {
            isOnCycle ||= member === t;
            const alias = isOnCycle ? this.aliases.get(member) : undefined;
            if (alias === undefined)
                continue;
            isAliased = true;
            if (!this.unnamed.has(member))
                this.unnamed.set(member, alias);
        }
        // a cycle of a type arktype didn't infer is TypeScript's to declare
        if (!isAliased &&
            !this.unnamed.has(t) &&
            (this.shared === undefined || this.arkDepth))
            this.unnamed.set(t, this.keysByPrinting.get(t));
    }
    printArk(reference, depth, key) {
        this.isHolding = true;
        const $ = reference.args[reference.name === "Type" ? 1 : 0];
        if ($)
            this.addAliases($);
        this.arkDepth++;
        const args = allPrinted(reference.args.map((arg, i) => {
            const argKey = argKeyOf(reference, key, i);
            if (arg.flags & this.shapeFlags &&
                !this.shapeNames.has(arg) &&
                !this.refused.has(arg) &&
                !this.unnamed.has(arg))
                this.unnamed.set(arg, argKey);
            return this.print(arg, depth, argKey);
        }));
        this.arkDepth--;
        return args && `import("arktype").${reference.name}<${args.join(", ")}>`;
    }
    addAliases($) {
        for (const alias of this.checker.getPropertiesOfType($)) {
            const t = this.checker.getTypeOfSymbol(alias);
            if (t.aliasSymbol?.name === "Submodule" && isArkExport(t.aliasSymbol)) {
                for (const submodule of t.aliasTypeArguments ?? [])
                    this.addAliases(submodule);
            }
            // a private alias is referenced without its `#`
            else if (t.flags & this.shapeFlags && !this.aliases.has(t))
                this.aliases.set(t, alias.name.replace(/^#/, ""));
        }
    }
    printStructure(t, depth, key) {
        const { ts, checker } = this;
        if (t.flags & ts.TypeFlags.EnumLiteral)
            return this.printEnum(t);
        if (t.isStringLiteral())
            return JSON.stringify(t.value);
        if (t.isNumberLiteral())
            return String(t.value);
        if (t.flags & ts.TypeFlags.BigIntLiteral) {
            const { negative, base10Value } = t.value;
            return `${negative ? "-" : ""}${base10Value}n`;
        }
        if (this.isMissing(t))
            return "never";
        if (t.flags & this.intrinsicFlags)
            return checker.typeToString(t);
        if (t.flags & (ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping)) {
            const printed = checker.typeToString(t, undefined, ts.TypeFormatFlags.NoTruncation);
            // a type it holds that only an import could name
            return printed.includes("import(") ? undefined : printed;
        }
        if (t.aliasSymbol && isArkExport(t.aliasSymbol)) {
            return this.printReference(`import("arktype").${t.aliasSymbol.name}`, t.aliasTypeArguments ?? [], depth);
        }
        if (t.isUnion())
            return this.printUnion(t.types, depth, key);
        if (t.isIntersection()) {
            return allPrinted(t.types.map(member => this.printOperand(member, depth, key)))?.join(" & ");
        }
        if (!(t.flags & ts.TypeFlags.Object))
            return;
        if (checker.isArrayType(t)) {
            const element = this.printOperand(checker.getTypeArguments(t)[0], depth, key);
            return (element &&
                `${t.symbol.name === "ReadonlyArray" ? "readonly " : ""}${element}[]`);
        }
        if (checker.isTupleType(t))
            return this.printTuple(t, depth, key);
        const objectFlags = t.objectFlags;
        if (objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped))
            return this.printObject(t, depth, key);
        if (objectFlags & ts.ObjectFlags.Reference) {
            const reference = arkReferenceOf(ts, checker, t);
            if (reference)
                return this.printArk(reference, depth, key);
            const target = t.target;
            return this.printReference(this.qualifierOf(target.symbol), checker
                .getTypeArguments(t)
                .slice(0, target.typeParameters?.length ?? 0), depth);
        }
        if (objectFlags & (ts.ObjectFlags.Class | ts.ObjectFlags.Interface))
            return this.qualifierOf(t.symbol);
    }
    printOperand(t, depth, key) {
        const printed = this.print(t, depth, key);
        return printed !== undefined && this.isCompound(t) ?
            `(${printed})`
            : printed;
    }
    isCompound(t) {
        const { TypeFlags } = this.ts;
        if (this.shapeNames.has(t))
            return false;
        if (t.isUnion()) {
            return (!(t.flags & (TypeFlags.Boolean | TypeFlags.EnumLiteral)) &&
                t.types.filter(member => !this.isMissing(member)).length > 1);
        }
        return t.isIntersection() || !!t.getCallSignatures().length;
    }
    // the undefined an optional key or element's declaration leaves out
    isMissing(t) {
        return (this.isExact &&
            !!(t.flags & this.ts.TypeFlags.Undefined) &&
            t !== this.checker.getUndefinedType());
    }
    printUnion(members, depth, key) {
        const nullish = this.ts.TypeFlags.Undefined | this.ts.TypeFlags.Null;
        const booleans = members.filter(member => member.flags & this.ts.TypeFlags.BooleanLiteral);
        const isBoolean = booleans.length === 2;
        // ordered as TypeScript prints them, with null and undefined last
        const printed = allPrinted([
            ...members.filter(member => !(member.flags & nullish)),
            ...members.filter(member => member.flags & nullish)
        ].flatMap(member => this.isMissing(member) || (isBoolean && member === booleans[1]) ? []
            : isBoolean && member === booleans[0] ? ["boolean"]
                : [this.printOperand(member, depth, key)]));
        return printed && (printed.join(" | ") || "never");
    }
    printTuple(t, depth, key) {
        const { ElementFlags } = this.ts;
        const target = t.target;
        const elements = allPrinted(this.checker
            .getTypeArguments(t)
            .slice(0, target.elementFlags.length)
            .map((element, i) => {
            const flags = target.elementFlags[i];
            const printed = flags & (ElementFlags.Rest | ElementFlags.Optional) ?
                this.printOperand(element, depth, key)
                : this.print(element, depth, key);
            return (printed &&
                (flags & ElementFlags.Variadic ? `...${printed}`
                    : flags & ElementFlags.Rest ? `...${printed}[]`
                        : flags & ElementFlags.Optional ? `${printed}?`
                            : printed));
        }));
        return (elements &&
            `${target.readonly ? "readonly " : ""}[${elements.join(", ")}]`);
    }
    printObject(t, depth, key) {
        const { ts, checker } = this;
        // TypeScript names a class, enum or namespace by `typeof`
        if (t.getConstructSignatures().length ||
            (t.symbol?.flags ?? 0) &
                (ts.SymbolFlags.Class | ts.SymbolFlags.Enum | ts.SymbolFlags.Module))
            return;
        const properties = checker.getPropertiesOfType(t);
        const indexInfos = checker.getIndexInfosOfType(t);
        const signatures = t.getCallSignatures();
        if (signatures.length) {
            return properties.length || indexInfos.length || signatures.length > 1 ?
                undefined
                : this.printSignature(signatures[0], depth, key);
        }
        const members = indexInfos.map(info => {
            const indexKey = this.print(info.keyType, depth + 1);
            const value = this.print(info.type, depth + 1);
            return (indexKey &&
                value &&
                `${info.isReadonly ? "readonly " : ""}[k: ${indexKey}]: ${value}`);
        });
        for (const property of properties) {
            // a symbol key, which the shared file can't name
            if (property.escapedName.startsWith("__@"))
                return;
            const value = this.print(checker.getTypeOfSymbol(property), depth + 1, property.name);
            members.push(value &&
                `${this.isReadonly(property) ? "readonly " : ""}${identifier.test(property.name) ?
                    property.name
                    : JSON.stringify(property.name)}${property.flags & ts.SymbolFlags.Optional ? "?" : ""}: ${value}`);
        }
        const printed = allPrinted(members);
        if (!printed)
            return;
        if (!printed.length)
            return "{}";
        const indentation = "    ".repeat(depth + 1);
        return `{\n${printed.map(member => `${indentation}${member};\n`).join("")}${"    ".repeat(depth)}}`;
    }
    printSignature(signature, depth, key) {
        const { ts, checker } = this;
        if (signature.typeParameters ||
            signature.thisParameter ||
            checker.getTypePredicateOfSignature(signature))
            return;
        const parameters = allPrinted(signature.parameters.map(parameter => {
            const declaration = parameter.valueDeclaration;
            // a destructured parameter has no name to declare
            if (!identifier.test(parameter.name))
                return;
            const printed = this.print(checker.getTypeOfSymbol(parameter), depth, parameter.name);
            if (printed === undefined)
                return;
            if (!declaration || !ts.isParameter(declaration))
                return `${parameter.name}: ${printed}`;
            return (declaration.dotDotDotToken ? `...${parameter.name}: ${printed}`
                : declaration.questionToken || declaration.initializer ?
                    `${parameter.name}?: ${printed}`
                    : `${parameter.name}: ${printed}`);
        }));
        const returned = this.print(checker.getReturnTypeOfSignature(signature), depth, key);
        return parameters && returned && `(${parameters.join(", ")}) => ${returned}`;
    }
    printReference(qualifier, args, depth) {
        if (!qualifier || !args.length)
            return qualifier;
        const printed = allPrinted(args.map(arg => this.print(arg, depth)));
        return printed && `${qualifier}<${printed.join(", ")}>`;
    }
    printEnum(t) {
        const declaration = t.symbol?.valueDeclaration;
        if (!declaration)
            return;
        if (this.ts.isEnumDeclaration(declaration))
            return this.qualifierOf(t.symbol);
        if (!this.ts.isEnumMember(declaration) || !identifier.test(t.symbol.name))
            return;
        const qualifier = this.qualifierOf(this.checker.getSymbolAtLocation(declaration.parent.name));
        return qualifier && `${qualifier}.${t.symbol.name}`;
    }
    qualifierOf(symbol) {
        const { ts, checker } = this;
        const declaration = symbol.declarations?.[0];
        if (!declaration)
            return;
        if (isArkExport(symbol))
            return `import("arktype").${symbol.name}`;
        // a global is named through globalThis, which no shape can shadow
        if (checker.resolveName(symbol.name, undefined, ts.SymbolFlags.Type, false) === symbol)
            return `globalThis.${symbol.name}`;
        const ambientModule = ts.findAncestor(declaration, node => ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name));
        const moduleName = ambientModule?.name
            ?.text;
        const moduleSymbol = checker.getSymbolAtLocation(ambientModule?.name ?? declaration.getSourceFile());
        // an augmentation's name is relative to its module, not the shared file
        const moduleFile = moduleSymbol?.declarations?.find(ts.isSourceFile);
        const specifier = moduleName && !moduleName.startsWith(".") ? moduleName
            : moduleFile && ts.isExternalModule(moduleFile) ?
                this.specifierOf(moduleFile.fileName)
                : undefined;
        const exported = specifier &&
            moduleSymbol &&
            checker
                .getExportsOfModule(moduleSymbol)
                .find(s => s === symbol ||
                (s.flags & ts.SymbolFlags.Alias &&
                    checker.getAliasedSymbol(s) === symbol));
        return exported && `import(${JSON.stringify(specifier)}).${exported.name}`;
    }
    specifierOf(fileName) {
        const path = this.declarationPathByFile[fileName];
        return path && specifierBetween(this.fromDir, path);
    }
    isReadonly(property) {
        const { Accessor, SetAccessor } = this.ts.SymbolFlags;
        return (!!(this.ts.getCheckFlags(property) & readonlyCheckFlag) ||
            (property.flags & Accessor && !(property.flags & SetAccessor)) ||
            !!property.declarations?.some(declaration => this.ts.getCombinedModifierFlags(declaration) &
                this.ts.ModifierFlags.Readonly));
    }
}
// a mapped property is readonly only by its internal check flags
const readonlyCheckFlag = 8;
const maxNesting = 100;
// how many types a Type's input or output looks through for the shapes it holds
const maxHeld = 1000;
// a Type's second argument is its scope
const argKeyOf = (reference, key, i) => reference.name === "Type" && i === 1 ? `${key}Scope` : key;
// a shape's text at any depth
const unindented = (printed) => printed.replace(/\n +/g, "\n");
const allPrinted = (printed) => printed.includes(undefined) ? undefined : printed;
const identifier = /^[$A-Z_a-z][\w$]*$/;
const isArkExport = (symbol) => arkExportNames[symbol.name] === 1 &&
    arkExport.test(symbol.declarations?.[0]?.getSourceFile().fileName ?? "");
const arkExportNames = {
    Default: 1,
    Out: 1,
    To: 1,
    Brand: 1,
    Json: 1,
    Submodule: 1
};
const arkExport = /[/\\](?:arktype|ark[/\\]type|@ark[/\\]util|ark[/\\]util)[/\\](?:out[/\\](?:_internal[/\\]util[/\\])?)?(?:attributes|generics|module|serialize)\.(?:d\.)?ts$/;
const shapeNameOf = (candidate) => {
    const name = candidate.replace(/[^\w$]/g, "_");
    return /^[$A-Z_a-z]/.test(name) && reservedNames[name] !== 1 ?
        name
        : `$${name}`;
};
// names an alias reference can't use, being keywords or globals
const reservedNames = flatMorph("any as bigint boolean break case catch class const continue debugger default delete do else enum export extends false finally for function globalThis if import in infer instanceof keyof never new null number object readonly return string super switch symbol this throw true try typeof undefined unique unknown var void while with".split(" "), (_, name) => [name, 1]);
