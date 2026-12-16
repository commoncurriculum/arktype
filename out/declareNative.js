import { throwError } from "./util.js";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { canonicalConfigPath, maxSolutionProjects, realpathLongestAncestor, sharedDeclarationFile, sourceRootOf, tsPath, writeSharedCollisionMessage } from "./declare.js";
// the specifiers each checker's API is loaded from, the first installed winning.
// The repo installs TypeScript 7 as `typescript-7` beside TypeScript 6
const entriesByChecker = {
    tsgo: ["typescript", "typescript-7"],
    // tsrs still exports the API from tsgo's previous unstable/ subpaths
    tsrs: ["tsrs/unstable"]
};
const isResolvable = (require, specifier) => {
    try {
        require.resolve(specifier);
        return true;
    }
    catch {
        return false;
    }
};
// tsrs's binary ships in a per-platform optional dependency, so it installs
// without one on a platform it doesn't build for
const hasTsrsBinary = (require) => {
    if (!isResolvable(require, "tsrs/package.json"))
        return false;
    if (process.env.TSRS_BINARY)
        return true;
    const packagePath = require.resolve("tsrs/package.json");
    const requireTsrs = createRequire(packagePath);
    const { optionalDependencies = {} } = requireTsrs(packagePath);
    return Object.keys(optionalDependencies).some(name => isResolvable(requireTsrs, `${name}/package.json`));
};
const requiresFor = (cwd) => [join(cwd, "package.json"), import.meta.url].map(from => createRequire(from));
const nativeVersionOf = (require, entry) => {
    const name = entry.split("/")[0];
    try {
        return require(`${name}/package.json`).version;
    }
    catch {
        return;
    }
};
// TypeScript 7.0 has no API
const isNativeVersion = (version) => /^(?:7\.(?:[1-9]|\d{2,})|(?:[89]|\d{2,})\.)/.test(version);
// the native checker installed, tsrs where its binary is
export const installedNativeChecker = (cwd) => {
    for (const require of requiresFor(cwd)) {
        if (hasTsrsBinary(require))
            return "tsrs";
        for (const entry of entriesByChecker.tsgo) {
            const version = nativeVersionOf(require, entry);
            if (version && isNativeVersion(version))
                return "tsgo";
        }
    }
};
const loadNative = (cwd, checker) => {
    for (const require of requiresFor(cwd)) {
        if (checker === "tsrs" && !hasTsrsBinary(require))
            continue;
        for (const entry of entriesByChecker[checker]) {
            const version = nativeVersionOf(require, entry);
            if (!version || (checker === "tsgo" && !isNativeVersion(version)))
                continue;
            let fs;
            try {
                fs = require(`${entry}/fs`);
            }
            catch {
                // older tsrs builds without /fs fall back to OS filesystem reads
            }
            return {
                sync: require(`${entry}/sync`),
                ast: require(`${entry}/ast`),
                fs,
                version
            };
        }
    }
    return throwError(writeNoNativeMessage(checker));
};
export const writeNoNativeMessage = (checker) => checker === "tsgo" ?
    'checker: "tsgo" reads TypeScript 7.1 or later\'s API, which 7.0 releases lack. Install `typescript@7.1` or later'
    : 'checker: "tsrs" reads tsrs\'s API from its binary for this platform. Install it: `npm i -D tsrs`';
// as TypeScript reads a path where it was built
const isCaseSensitive = process.platform !== "win32" && process.platform !== "darwin";
const findConfig = (cwd) => {
    for (let dir = cwd;; dir = dirname(dir)) {
        const path = join(dir, "tsconfig.json");
        if (existsSync(path))
            return path;
        if (dirname(dir) === dir)
            return;
    }
};
// TypeScript 6's view of TypeScript 7's objects, each viewed once so a view's
// identity is its object's
class Views {
    native;
    project;
    checker;
    types = new WeakMap();
    symbols = new WeakMap();
    signatures = new WeakMap();
    declarations = new Map();
    constructor(native, project) {
        this.native = native;
        this.project = project;
        this.checker = project.checker;
    }
    type(t) {
        if (!t)
            return;
        let view = this.types.get(t);
        if (!view)
            this.types.set(t, (view = new TypeView(this, t)));
        return view;
    }
    symbol(s) {
        if (!s)
            return;
        let view = this.symbols.get(s);
        if (!view)
            this.symbols.set(s, (view = new SymbolView(this, s)));
        return view;
    }
    signature(s) {
        let view = this.signatures.get(s);
        if (!view)
            this.signatures.set(s, (view = new SignatureView(this, s)));
        return view;
    }
    // the node a handle names, fetching its file once
    resolve(handle) {
        if (!handle)
            return;
        const key = `${handle.path}\0${handle.index}`;
        if (!this.declarations.has(key))
            this.declarations.set(key, handle.resolve(this.project));
        return this.declarations.get(key);
    }
}
const rawOf = (view) => view.raw;
class TypeView {
    views;
    raw;
    cache = {};
    constructor(views, raw) {
        this.views = views;
        this.raw = raw;
    }
    memo(key, get) {
        if (!(key in this.cache))
            this.cache[key] = get();
        return this.cache[key];
    }
    get flags() {
        return this.raw.flags;
    }
    get objectFlags() {
        return this.raw.objectFlags ?? 0;
    }
    get symbol() {
        return this.memo("symbol", () => this.views.symbol(this.raw.getSymbol()));
    }
    get aliasSymbol() {
        return this.memo("aliasSymbol", () => this.views.symbol(this.raw.getAliasSymbol()));
    }
    get aliasTypeArguments() {
        return this.memo("aliasTypeArguments", () => {
            if (!this.raw.getAliasSymbol())
                return;
            return this.raw.getAliasTypeArguments().map(t => this.views.type(t));
        });
    }
    get types() {
        return this.memo("types", () => this.raw
            .getTypes()
            .map(t => this.views.type(t)));
    }
    get value() {
        const { value } = this.raw;
        return typeof value === "bigint" ?
            {
                negative: value < 0n,
                base10Value: String(value < 0n ? -value : value)
            }
            : value;
    }
    get target() {
        return this.memo("target", () => this.views.type(this.raw.getTarget()));
    }
    // as a reference's target
    get typeParameters() {
        return this.memo("typeParameters", () => {
            const parameters = this.raw.getTypeParameters();
            return parameters.length ?
                parameters.map(t => this.views.type(t))
                : undefined;
        });
    }
    get outerTypeParameters() {
        return this.memo("outerTypeParameters", () => {
            const parameters = this.raw.getOuterTypeParameters();
            return parameters.length ?
                parameters.map(t => this.views.type(t))
                : undefined;
        });
    }
    get elementFlags() {
        return this.raw.elementFlags;
    }
    get readonly() {
        return this.raw.readonly;
    }
    isUnion() {
        return this.raw.isUnionType();
    }
    isIntersection() {
        return this.raw.isIntersectionType();
    }
    isUnionOrIntersection() {
        return this.raw.isUnionType() || this.raw.isIntersectionType();
    }
    isStringLiteral() {
        return this.raw.isStringLiteralType();
    }
    isNumberLiteral() {
        return this.raw.isNumberLiteralType();
    }
    getCallSignatures() {
        return this.memo("callSignatures", () => this.raw.getCallSignatures().map(s => this.views.signature(s)));
    }
    getConstructSignatures() {
        return this.memo("constructSignatures", () => this.raw.getConstructSignatures().map(s => this.views.signature(s)));
    }
}
class SymbolView {
    views;
    raw;
    resolvedDeclarations;
    constructor(views, raw) {
        this.views = views;
        this.raw = raw;
    }
    get name() {
        return this.raw.name;
    }
    get escapedName() {
        return this.raw.escapedName;
    }
    get flags() {
        return this.raw.flags;
    }
    get checkFlags() {
        return this.raw.checkFlags;
    }
    get declarations() {
        return (this.resolvedDeclarations ??= this.raw.declarations.flatMap(handle => this.views.resolve(handle) ?? []));
    }
    get valueDeclaration() {
        return this.views.resolve(this.raw.valueDeclaration);
    }
}
class SignatureView {
    views;
    raw;
    constructor(views, raw) {
        this.views = views;
        this.raw = raw;
    }
    get typeParameters() {
        return this.raw.typeParameters?.length ?
            this.raw.getTypeParameters().map(t => this.views.type(t))
            : undefined;
    }
    get thisParameter() {
        return this.raw.thisParameter ?
            this.views.symbol(this.raw.getThisParameter())
            : undefined;
    }
    get parameters() {
        return this.raw.getParameters().map(s => this.views.symbol(s));
    }
    get declaration() {
        return this.views.resolve(this.raw.declaration);
    }
}
// TypeScript 6's checker, as far as the declarations read one
const checkerOf = (views) => {
    const { checker } = views;
    const { ast } = views.native;
    const type = (t) => views.type(t);
    const symbols = (symbols) => symbols.map(s => views.symbol(s));
    const view = {
        getTypeOfSymbol: (s) => type(checker.getTypeOfSymbol(rawOf(s))),
        getDeclaredTypeOfSymbol: (s) => type(checker.getDeclaredTypeOfSymbol(rawOf(s))),
        getSymbolAtLocation: (node) => views.symbol(ast.isSourceFile(node) ?
            checker.getSymbolOfSourceFile(node.fileName)
            : checker.getSymbolAtLocation(node)),
        getSignatureFromDeclaration: (node) => {
            const signature = checker.getSignatureFromDeclaration(node);
            return signature && views.signature(signature);
        },
        getReturnTypeOfSignature: (s) => type(checker.getReturnTypeOfSignature(rawOf(s))),
        getTypePredicateOfSignature: (s) => checker.getTypePredicateOfSignature(rawOf(s)),
        getTypeAtLocation: (node) => type(checker.getTypeAtLocation(node)),
        getTypeArguments: (t) => checker
            .getTypeArguments(rawOf(t))
            .map(arg => type(arg)),
        getPropertiesOfType: (t) => symbols(checker.getPropertiesOfType(rawOf(t))),
        getPropertyOfType: (t, name) => views.symbol(checker.getPropertyOfType(rawOf(t), name)),
        getIndexInfosOfType: (t) => checker.getIndexInfosOfType(rawOf(t)).map(info => ({
            keyType: type(info.keyType),
            type: type(info.valueType),
            isReadonly: info.isReadonly
        })),
        isArrayType: (t) => checker.isArrayType(rawOf(t)),
        isTupleType: (t) => checker.isTupleType(rawOf(t)),
        typeToString: (t, _, flags) => checker.typeToString(rawOf(t), undefined, flags),
        getUndefinedType: () => type(checker.getUndefinedType()),
        resolveName: (name, location, meaning, excludeGlobals) => views.symbol(checker.resolveName(name, meaning, location, excludeGlobals)),
        getExportsOfModule: (s) => symbols(checker.getExportsOfModule(rawOf(s))),
        tryGetMemberInModuleExports: (name, s) => views.symbol(checker.getMemberInModuleExports(rawOf(s), name)),
        getAliasedSymbol: (s) => views.symbol(checker.getAliasedSymbol(rawOf(s)))
    };
    return view;
};
// TypeScript 6's namespace, as far as the declarations read one
const typeScriptOf = (native) => {
    const { sync, ast } = native;
    const leadingComments = (node) => {
        const file = node.getSourceFile();
        const text = file.text;
        return (ast.getLeadingCommentRanges(text, node.pos) ?? []).map(range => ({
            text: text.slice(range.pos + 2, range.end - 2)
        }));
    };
    return {
        ...ast,
        TypeFlags: sync.TypeFlags,
        ObjectFlags: sync.ObjectFlags,
        SymbolFlags: sync.SymbolFlags,
        ElementFlags: sync.ElementFlags,
        ModifierFlags: sync.ModifierFlags,
        TypeFormatFlags: sync.TypeFormatFlags,
        DiagnosticCategory: sync.DiagnosticCategory,
        isParameter: ast.isParameterDeclaration,
        isPropertySignature: ast.isPropertySignatureDeclaration,
        isMethodSignature: ast.isMethodSignatureDeclaration,
        forEachChild: (node, visit) => node.forEachChild(visit),
        findAncestor: (node, isMatch) => {
            for (; node; node = node.parent)
                if (isMatch(node))
                    return node;
        },
        getNameOfDeclaration: (node) => node.name,
        getCheckFlags: (s) => s.checkFlags,
        // a declaration's text is all there is to tell elision from
        getSyntheticLeadingComments: leadingComments,
        getOriginalNode: (node) => node
    };
};
const programOf = (project, checker) => {
    const view = {
        getTypeChecker: () => checker,
        getCompilerOptions: () => project.program.getCompilerOptions(),
        getCurrentDirectory: () => project.currentDirectory,
        getSourceFile: (path) => project.program.getSourceFile(path)
    };
    return view;
};
const moduleResolverOf = (api, views, program) => {
    const checker = program.getTypeChecker();
    const options = views.project.program.getCompilerOptions();
    const { ModuleKind, ModuleResolutionKind } = views.native.sync;
    const isNodeResolution = (options.moduleResolution !== undefined &&
        options.moduleResolution !== ModuleResolutionKind.Unknown) ?
        options.moduleResolution === ModuleResolutionKind.Node16 ||
            options.moduleResolution === ModuleResolutionKind.NodeNext
        : options.module !== undefined &&
            options.module >= ModuleKind.Node16 &&
            options.module <= ModuleKind.NodeNext;
    const resolver = api.createModuleResolver(options);
    return (specifier, source) => {
        const ambient = checker.resolveName(`"${specifier}"`, undefined, views.native.sync.SymbolFlags.ValueModule, false);
        if (ambient)
            return ambient;
        const implied = isNodeResolution ?
            views.project.program.getSourceFileMetadata(source.fileName)
                ?.impliedNodeFormat
            : undefined;
        const resolutionMode = /\.(?:m[jt]s|d\.mts)$/i.test(source.fileName) ? ModuleKind.ESNext
            : /\.(?:c[jt]s|d\.cts)$/i.test(source.fileName) ? ModuleKind.CommonJS
                : implied === ModuleKind.CommonJS || implied === ModuleKind.ESNext ?
                    implied
                    : undefined;
        const resolved = resolver.resolveModuleName(specifier, dirname(source.fileName), resolutionMode).resolvedModule;
        const file = resolved && program.getSourceFile(resolved.resolvedFileName);
        return file && checker.getSymbolAtLocation(file);
    };
};
const isMarked = (node, file) => file.text.slice(node.pos, node.getStart(file)).includes("/*elided*/");
const writtenTypeOf = (file) => file.statements[0].type;
const applyEdits = (text, edits) => edits
    .sort((l, r) => r.start - l.start)
    .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), text);
// the code TypeScript 7 reports a declaration it writes as any with
const cyclicCode = 5088;
// TS2742 and TS2883: the inferred type can't be named without a reference to a
// module that isn't portable, such as an upstream package's ~arktype.d.ts that
// its exports don't list, reached through node_modules
const portabilityCodes = new Set([2742, 2883]);
const referencedFilesOf = (api, references, canonical) => {
    if (!references?.length)
        return;
    const excluded = new Set();
    const visited = new Set();
    const visit = (refs) => {
        if (!refs?.length)
            return;
        for (const { path } of refs) {
            const refConfig = /\.json$/i.test(path) ? path : join(path, "tsconfig.json");
            const key = canonical(refConfig);
            if (visited.has(key))
                continue;
            visited.add(key);
            try {
                const refParsed = api.parseConfigFile(refConfig);
                for (const fileName of refParsed.fileNames)
                    excluded.add(canonical(fileName));
                visit(refParsed.projectReferences);
            }
            catch {
                // unreadable reference is reported by the checker itself
            }
        }
    };
    visit(references);
    return excluded;
};
const nativeOverlayFs = (overlay, serverFS, cwd) => ({
    fileExists: path => (overlay.get(path) !== undefined ? true : serverFS.useOS),
    readFile: path => overlay.get(path) ?? serverFS.useOS,
    directoryExists: path => (overlay.hasDir(path) ? true : serverFS.useOS),
    getAccessibleEntries: serverFS.useOS,
    realpath: path => overlay.get(path) !== undefined || overlay.hasDir(path) ?
        tsPath(realpathLongestAncestor(path, cwd))
        : serverFS.useOS,
    stat: path => overlay.get(path) !== undefined || overlay.hasDir(path) ?
        serverFS.fakeStat
        : serverFS.useOS,
    writeFile: serverFS.noop,
    removeFile: serverFS.noop
});
// discover referenced projects in dependency-first topological order (post-order
// DFS) using a single native API process before opening each project
export const discoverNativeProjects = (cwd, checker, entry) => {
    const { sync } = loadNative(cwd, checker);
    const api = new sync.API({ cwd });
    const ordered = [];
    const diagnostics = entry.diagnostics ? [entry.diagnostics] : [];
    let errors = entry.errors;
    const visiting = new Set();
    const visited = new Set([canonicalConfigPath(entry.configPath, cwd)]);
    let discovered = 1;
    const visit = (configPath) => {
        const resolvedPath = resolve(cwd, configPath);
        const key = canonicalConfigPath(resolvedPath, cwd);
        if (visited.has(key) || visiting.has(key))
            return;
        if (discovered >= maxSolutionProjects) {
            throwError(`Exceeded ${maxSolutionProjects} referenced projects while traversing project references. Run \`ark declare --tsconfig <path>\` for a single project.`);
        }
        discovered++;
        visiting.add(key);
        let parsed;
        try {
            parsed = api.parseConfigFile(resolvedPath);
        }
        catch {
            // openNative reports unreadable configs through its normal diagnostics
        }
        for (const ref of parsed?.projectReferences ?? []) {
            visit(/\.json$/i.test(ref.path) ? ref.path : join(ref.path, "tsconfig.json"));
        }
        visiting.delete(key);
        visited.add(key);
        if (!parsed || parsed.fileNames.length || !parsed.projectReferences?.length)
            ordered.push(resolvedPath);
        else {
            // skipped intermediate solution configs won't go to openNative, so collect
            // their config parsing diagnostics here (e.g. unknown compiler options)
            try {
                const proj = api
                    .createSnapshot({ openProjects: [resolvedPath] })
                    .getConfiguredProject(resolvedPath);
                const configDiags = proj?.program.getConfigFileParsingDiagnostics();
                if (configDiags?.length) {
                    const formatted = sync.formatDiagnostics(configDiags, {
                        getCanonicalFileName: path => path,
                        getCurrentDirectory: () => cwd,
                        getNewLine: () => "\n"
                    });
                    if (formatted)
                        diagnostics.push(formatted);
                    errors += configDiags.filter(diagnostic => diagnostic.category === sync.DiagnosticCategory.Error).length;
                }
            }
            catch {
                // leave unreadable intermediate configs to fail when opened directly
            }
        }
    };
    try {
        for (const ref of entry.references)
            visit(ref);
    }
    finally {
        api.close();
    }
    return { ordered, diagnostics, errors };
};
export const openNative = (cwd, checker, tsconfig, overlay) => {
    const native = loadNative(cwd, checker);
    const { sync, ast } = native;
    const configPath = tsconfig ?
        resolve(cwd, tsconfig)
        : (findConfig(cwd) ??
            throwError(`No tsconfig.json is in ${cwd} or a directory above it. Create ${join(cwd, "tsconfig.json")}, as { "compilerOptions": { "rootDir": "src", "outDir": "dist" }, "include": ["src"] }, or name the one tsc builds with as --tsconfig, or as "tsconfig" in ark.json.`));
    const fs = overlay?.files.size && native.fs ?
        nativeOverlayFs(overlay, native.fs.serverFS, cwd)
        : undefined;
    const api = new sync.API(fs ? { cwd, fs } : { cwd });
    try {
        const project = api
            .createSnapshot({ openProjects: [configPath] })
            .getConfiguredProject(configPath) ??
            throwError(`${configPath} couldn't be read as a tsconfig`);
        const views = new Views(native, project);
        const tsView = typeScriptOf(native);
        const checkerView = checkerOf(views);
        const program = programOf(project, checkerView);
        const raw = project.program;
        const canonical = (path) => {
            const normalized = path.split("\\").join("/");
            return isCaseSensitive ? normalized : normalized.toLowerCase();
        };
        const parsed = api.parseConfigFile(configPath);
        if (!parsed.fileNames.length && parsed.projectReferences?.length) {
            const configDiagnostics = raw.getConfigFileParsingDiagnostics();
            const referencePaths = parsed.projectReferences.map(({ path }) => /\.json$/i.test(path) ? path : join(path, "tsconfig.json"));
            const result = {
                configPath,
                references: referencePaths,
                diagnostics: sync.formatDiagnostics(configDiagnostics, {
                    getCanonicalFileName: path => path,
                    getCurrentDirectory: () => cwd,
                    getNewLine: () => "\n"
                }),
                errors: configDiagnostics.filter(diagnostic => diagnostic.category === sync.DiagnosticCategory.Error).length
            };
            api.close();
            return result;
        }
        // when a project has projectReferences, tsgo loads referenced projects' source
        // files alongside its own; exclude referenced projects' files (while keeping
        // transitively imported local files) so upstream projects are not re-emitted
        // into their src/ directories or collided across diamond dependents
        const referencedFiles = referencedFilesOf(api, parsed.projectReferences, canonical);
        const emitted = raw
            .getSourceFileNames()
            .flatMap(fileName => {
            const file = raw.getSourceFile(fileName);
            return (file &&
                !file.isDeclarationFile &&
                !raw.isSourceFileFromExternalLibrary(file) &&
                /\.[cm]?[jt]sx?$/.test(file.fileName) &&
                (!referencedFiles ||
                    !referencedFiles.has(canonical(file.fileName)))) ?
                [file]
                : [];
        })
            .sort((l, r) => (l.fileName < r.fileName ? -1 : 1));
        const emit = raw.getDeclarationEmit(emitted.map(file => file.fileName));
        const outputsBySource = new Map();
        const declarationPathByFile = {};
        const options = raw.getCompilerOptions();
        const root = (options.declarationDir ??
            options.outDir ??
            options.rootDir ??
            dirname(configPath))
            .split("\\")
            .join("/");
        const sharedPath = `${root}/${sharedDeclarationFile}`;
        for (const [path, output] of emit.outputFiles) {
            if (!/\.d\.[cm]?ts$/.test(path))
                continue;
            if (canonical(path) === canonical(sharedPath))
                throwError(writeSharedCollisionMessage(output.sourceFileName));
            outputsBySource.set(output.sourceFileName, [path, output.text]);
            declarationPathByFile[output.sourceFileName] = path;
        }
        // what the last emit redeclared, so TypeScript's cycle that it named isn't reported
        let redeclared = new Set();
        // what the last emit redeclared whole, superseding portability errors on its name
        let redeclaredWhole = new Set();
        let inferredInFile = new Map();
        const hasPortabilityDiagnostic = (inferred) => emit.diagnostics.some(d => portabilityCodes.has(d.code) &&
            d.fileName === inferred.fileName &&
            inferred.namePos < d.end &&
            d.pos < inferred.nameEnd);
        const emitModules = ({ inferredByNode, retype, onElided }) => {
            redeclared = new Set();
            redeclaredWhole = new Set();
            inferredInFile = new Map();
            const indexByFile = new Map();
            const nodeByInferred = new Map();
            for (const [node, inferred] of inferredByNode) {
                nodeByInferred.set(inferred, node);
                const { fileName } = inferred;
                if (!indexByFile.has(fileName))
                    indexByFile.set(fileName, { byName: {} });
                const index = indexByFile.get(fileName);
                if (ast.isExportAssignment(node))
                    index.default = inferred;
                else
                    index.byName[inferred.key] = inferred;
                if (!inferredInFile.has(fileName))
                    inferredInFile.set(fileName, []);
                inferredInFile.get(fileName).push(inferred);
            }
            const files = {};
            const parsed = [];
            try {
                for (const source of emitted) {
                    const output = outputsBySource.get(source.fileName);
                    if (!output)
                        continue;
                    const [path, text] = output;
                    const index = indexByFile.get(source.fileName);
                    if (!index) {
                        files[path] = text;
                        reportElided(api, path, text, source.fileName, onElided, ast);
                        continue;
                    }
                    const retained = api.createSourceFile(path, text);
                    parsed.push(retained);
                    const declaration = retained.sourceFile;
                    const exported = declaration.statements.find(ast.isExportAssignment);
                    const defaultName = exported &&
                        ast.isIdentifier(exported.expression) &&
                        exported.expression.text;
                    const inferredNamed = (name) => name === defaultName ?
                        (index.default ?? index.byName[name])
                        : index.byName[name];
                    const edits = [];
                    const writtenTextOf = (inferred) => {
                        const node = nodeByInferred.get(inferred);
                        if (!node)
                            return;
                        return project.checker.typeToString(rawOf(inferred.type), node, sync.TypeFormatFlags.NoTruncation |
                            sync.TypeFormatFlags.MultilineObjectLiterals);
                    };
                    // a type as TypeScript's checker writes it, parsed where it can be read
                    const writtenOf = (inferred) => {
                        const text = writtenTextOf(inferred);
                        if (text === undefined)
                            return;
                        const retained = api.createSourceFile(`${path}.written.d.ts`, `type Written = ${text};\n`);
                        parsed.push(retained);
                        return retained;
                    };
                    // a type to declare where TypeScript declared none, as a destructured
                    // name, is written as its checker writes it
                    const retyped = (inferred, type) => {
                        // TypeScript 7.1 declares a type a cycle recurs in as any, which its
                        // checker still writes out whole, with any where the cycle recurs
                        const isCycleAny = !type ||
                            (type.kind === ast.SyntaxKind.AnyKeyword &&
                                !(inferred.type.flags & sync.TypeFlags.Any));
                        const written = isCycleAny ? writtenOf(inferred) : undefined;
                        const file = written?.sourceFile ?? declaration;
                        const node = written ? writtenTypeOf(written.sourceFile) : type;
                        if (!node)
                            return;
                        // tsrs, like 6, marks where it elides a cycle, but not everywhere
                        const result = retype(inferred, node, source, true);
                        if (!result)
                            return;
                        if (!result.byNode) {
                            redeclared.add(inferred);
                            redeclaredWhole.add(inferred);
                            return result.printed;
                        }
                        const start = node.getStart(file);
                        const replacements = [
                            ...[...result.byNode],
                            // marked as TypeScript 6 marks a cycle it elides
                            ...result.unnamedCycles
                                .filter(cycle => !isMarked(cycle, file))
                                .map((cycle) => [cycle, "/*elided*/ any"])
                        ];
                        const named = applyEdits(node.getText(file), replacements.map(([replaced, text]) => ({
                            start: replaced.getStart(file) - start,
                            end: replaced.end - start,
                            text
                        })));
                        const isElided = /\/\*elided\*\//.test(named) ||
                            (isCycleAny && (!written || result.unnamedCycles.length > 0));
                        // a cycle no shape names is declared as printed, where it could be
                        if (isElided && result.printed !== undefined) {
                            redeclared.add(inferred);
                            redeclaredWhole.add(inferred);
                            return result.printed;
                        }
                        if (!written)
                            return replacements.length ? named : undefined;
                        // don't overwrite `: any` with a checker-printed non-portable type
                        if (hasPortabilityDiagnostic(inferred))
                            return undefined;
                        if (!isElided)
                            redeclared.add(inferred);
                        return named;
                    };
                    const retypeNode = (inferred, type) => {
                        if (!inferred || !type)
                            return;
                        const text = retyped(inferred, type);
                        if (text !== undefined) {
                            edits.push({
                                start: type.getStart(declaration),
                                end: type.end,
                                text
                            });
                        }
                    };
                    for (const statement of declaration.statements) {
                        if (ast.isVariableStatement(statement)) {
                            for (const declared of statement.declarationList.declarations) {
                                if (ast.isIdentifier(declared.name))
                                    retypeNode(inferredNamed(declared.name.text), declared.type);
                                else if (ast.isObjectBindingPattern(declared.name)) {
                                    edits.push(...destructured(declared, index.byName, retyped, writtenTextOf, declaration, ast));
                                }
                            }
                        }
                        else if (ast.isFunctionDeclaration(statement) && statement.name)
                            retypeNode(index.byName[statement.name.text], statement.type);
                    }
                    const redeclaredText = applyEdits(text, edits);
                    files[path] = redeclaredText;
                    reportElided(api, path, redeclaredText, source.fileName, onElided, ast);
                }
                return files;
            }
            finally {
                for (const retained of parsed)
                    retained.dispose();
            }
        };
        const finish = () => {
            const elided = [];
            const diagnostics = [
                ...raw.getConfigFileParsingDiagnostics(),
                ...raw.getGlobalDiagnostics(),
                ...emitted.flatMap(file => [
                    ...raw.getSyntacticDiagnostics(file.fileName),
                    ...raw.getSemanticDiagnostics(file.fileName)
                ]),
                ...emit.diagnostics.filter(diagnostic => {
                    const isPortability = portabilityCodes.has(diagnostic.code);
                    if ((!isPortability && diagnostic.code !== cyclicCode) ||
                        !diagnostic.fileName)
                        return true;
                    // a destructured const is reported for its pattern, which holds each name;
                    // portability errors on a function's parameter or const's initializer must
                    // not match a redeclared return/binding name (see isSupersededPortabilityDiagnostic)
                    const reported = inferredInFile
                        .get(diagnostic.fileName)
                        ?.filter(inferred => isPortability ?
                        inferred.namePos < diagnostic.end &&
                            diagnostic.pos < inferred.nameEnd
                        : inferred.pos < diagnostic.end && diagnostic.pos < inferred.end);
                    if (!reported?.length)
                        return true;
                    // what's redeclared whole no longer holds the reference TypeScript's
                    // own inferred type would have had, as ark/aot/declare.ts drops for tsjs
                    if (isPortability)
                        return !reported.every(inferred => redeclaredWhole.has(inferred));
                    // TypeScript 7.1 writes a cycle it can't name as any and reports it,
                    // where 6 wrote it as any without a word, so either is warned of alike
                    for (const inferred of reported)
                        if (!redeclared.has(inferred))
                            elided.push(inferred);
                    return false;
                })
            ];
            return {
                diagnostics: sync.formatDiagnostics(diagnostics, {
                    getCanonicalFileName: path => path,
                    getCurrentDirectory: () => cwd,
                    getNewLine: () => "\n"
                }),
                errors: diagnostics.filter(diagnostic => diagnostic.category === sync.DiagnosticCategory.Error).length,
                elided: elided.map(({ fileName, key }) => ({ fileName, name: key }))
            };
        };
        return {
            configPath,
            ts: tsView,
            program,
            emitted: emitted,
            root,
            sharedPath,
            sourceRoot: sourceRootOf(configPath, emitted, options),
            declarationPathByFile,
            resolveModule: moduleResolverOf(api, views, program),
            emitModules,
            finish,
            dispose: () => api.close()
        };
    }
    catch (e) {
        try {
            api.close();
        }
        catch {
            // preserve the original error
        }
        throw e;
    }
};
// `const { a, b } = scope(...).export()`, which TypeScript 7 declares as one
// destructured const, is declared as a const each, as 6 declares it
const destructured = (declared, byName, retyped, writtenTextOf, declaration, ast) => {
    const pattern = declared.name;
    const consts = [];
    let hasRetyped = false;
    const literalMembers = declared.type && ast.isTypeLiteralNode(declared.type) ?
        declared.type.members
        : undefined;
    const declaredPropertyType = (element) => {
        if (!literalMembers || element.dotDotDotToken || element.initializer)
            return;
        const keyNode = element.propertyName ?? element.name;
        const propName = keyNode && (ast.isIdentifier(keyNode) || ast.isStringLiteral(keyNode)) ?
            keyNode.text
            : undefined;
        if (propName === undefined)
            return;
        for (const member of literalMembers) {
            if (ast.isPropertySignatureDeclaration(member) &&
                !member.postfixToken &&
                member.type &&
                (ast.isIdentifier(member.name) || ast.isStringLiteral(member.name)) &&
                member.name.text === propName)
                return member.type.getText(declaration);
        }
    };
    for (const element of pattern.elements) {
        if (!element.name || !ast.isIdentifier(element.name))
            return [];
        const inferred = byName[element.name.text];
        if (!inferred)
            return [];
        const next = retyped(inferred, undefined);
        if (next !== undefined) {
            hasRetyped = true;
            consts.push(`${element.name.text}: ${next}`);
        }
        else {
            const fallback = declaredPropertyType(element) ?? writtenTextOf(inferred);
            if (fallback === undefined)
                return [];
            consts.push(`${element.name.text}: ${fallback}`);
        }
    }
    return hasRetyped ?
        [
            {
                start: declared.getStart(declaration),
                end: declared.end,
                text: consts.join(", ")
            }
        ]
        : [];
};
const reportElided = (api, path, text, fileName, onElided, ast) => {
    if (!text.includes("/*elided*/"))
        return;
    const retained = api.createSourceFile(path, text);
    try {
        const file = retained.sourceFile;
        for (const statement of file.statements) {
            const declarations = ast.isVariableStatement(statement) ?
                [...statement.declarationList.declarations]
                : [statement];
            for (const declaration of declarations) {
                if (!declaration.getText(file).includes("/*elided*/"))
                    continue;
                const name = declaration.name;
                onElided(fileName, name && ast.isIdentifier(name) ? name.text : "a declaration");
            }
        }
    }
    finally {
        retained.dispose();
    }
};
