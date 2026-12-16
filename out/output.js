import { noIssueFeatures, precompileStandalone, precompileStandaloneModules, writeFixConfig, writeLazyRead } from "arktype/internal/standalone.ts";
import MagicString from "magic-string";
import { reasonsOf } from "./diagnostics.js";
import { contains } from "./graph.js";
import { minifiedSizeOf } from "./runtimeSize.js";
import { exportNameOf } from "./scope.js";
import { combinesChecks, smallerOf } from "./smaller.js";
export const formatImportName = (name) => /^[$A-Z_a-z][\w$]*$/.test(name) ? name : JSON.stringify(name);
export const noValidators = {
    code: "",
    modules: {},
    folds: {},
    checking: [],
    values: [],
    calls: {},
    issues: noIssueFeatures
};
// one bad export refuses a whole artifact, so retry each alone
export const writeValidators = (exportsByName, opts, refusalsByName, inline) => {
    const write = (names, combines = true) => {
        const exports = Object.fromEntries(names.map(name => [name, exportsByName[name]]));
        return (inline ? precompileStandalone : precompileStandaloneModules)(exports, combines ? opts : { ...opts, combines: false });
    };
    let names = Object.keys(exportsByName);
    let written;
    try {
        written = write(names);
    }
    catch {
        names = names.filter(name => {
            try {
                write([name]);
                return true;
            }
            catch (e) {
                refusalsByName[name] = reasonsOf(e);
                return false;
            }
        });
        // e.g. every export under a configured locale
        if (!names.length)
            return noValidators;
        written = write(names);
    }
    // a program choosing for its modules has chosen checkers
    return combinesChecks(opts) && opts.combines === undefined ?
        smallerOf(written, () => write(names, false), minifiedSizeOf)
        : written;
};
// fixes the configuration as a failed definition does
export const writeParseErrorThrower = (message, configured, progress) => `import * as runtime from "arktype/runtime"\n\nfunction throwParseError(${progress ? "progress" : ""}) {\n\t${progress ? `runtime.checkProgress(progress, ${progress[0]}, ${JSON.stringify(progress[1])})\n\t` : ""}${writeFixConfig(configured)}\n\tthrow new runtime.ParseError(${JSON.stringify(message)})\n}\n\nexport { throwParseError as default }\n`;
// the runtime's own where nothing was fingerprinted
export const writeConfigFixer = (configured) => configured ?
    `import * as runtime from "arktype/runtime"\n\nfunction fixConfig() {\n\t${writeFixConfig(configured)}\n}\n\nexport { fixConfig as default }\n`
    : `import { fixConfig } from "arktype/runtime"\n\nexport { fixConfig as default }\n`;
export const writeUnitTable = (units) => `import { registerPrecompiledUnits } from "arktype/internal/precompiled.js"\n\nregisterPrecompiledUnits({ ${Object.entries(units)
    .map(([key, unit]) => `${JSON.stringify(key)}: ${unit}`)
    .join(", ")} })\n`;
// each module runs in a function atop its importer
export const inlineModules = (module, s, prefix, modules, imports, moduleOf) => {
    const importsBySource = {};
    let declarations = "";
    let loaders = 0;
    for (const specifier in imports) {
        const inlined = moduleOf(specifier, modules[specifier]);
        const locals = imports[specifier];
        const names = Object.keys(locals);
        const call = inlinedCallOf(inlined, names, module, prefix, importsBySource);
        if (!names.length) {
            declarations += `;${call};\n`;
            continue;
        }
        // declared, so a cycle can call them before the body runs
        const exports = `${prefix}$exports${loaders}`;
        const load = `${prefix}$load${loaders++}`;
        declarations += `var ${exports};\nfunction ${load}() {\nreturn ${writeLazyRead(exports, call)}\n}\n${names
            .map(name => `function ${locals[name]}(...args) {\nreturn ${load}()[${JSON.stringify(name)}](...args)\n}\n`)
            .join("")}${load}();\n`;
    }
    if (!declarations)
        return "";
    // on the right, so after the imports written there
    s.prependRight(importsEndOf(module.program), `\n${declarations}`);
    return Object.entries(importsBySource)
        .map(([source, { namespace, isPassed, locals }]) => {
        const from = JSON.stringify(source);
        const named = Object.entries(locals).map(([name, local]) => `${formatImportName(name)} as ${local}`);
        let written = isPassed ? `\nimport * as ${namespace} from ${from}` : "";
        if (named.length)
            written += `\nimport { ${named.join(", ")} } from ${from}`;
        return written || `\nimport ${from}`;
    })
        .join("");
};
// a module's body as a call passing what it imports, returning what it exports
// by the names given; a global the inlining module declares is passed as itself
const inlinedCallOf = (inlined, names, module, prefix, importsBySource) => {
    const body = new MagicString(inlined.source);
    const params = [];
    const args = [];
    const localsByName = {};
    for (const statement of inlined.program.body) {
        if (statement.type === "ImportDeclaration") {
            const imported = (importsBySource[statement.source.value] ??= {
                namespace: `${prefix}$${Object.keys(importsBySource).length}`,
                isPassed: false,
                locals: {}
            });
            // imported by name, so a bundler can drop the exports none read
            const localOf = (name) => (imported.locals[name] ??= `${imported.namespace}$${/^[$A-Z_a-z][\w$]*$/.test(name) ? name : (Object.keys(imported.locals).length)}`);
            for (const binding of statement.specifiers) {
                if (binding.type !== "ImportNamespaceSpecifier") {
                    params.push(binding.local.name);
                    args.push(localOf(binding.type === "ImportSpecifier" ?
                        exportNameOf(binding.imported)
                        : "default"));
                    continue;
                }
                const members = membersReadOf(inlined, binding.local.name);
                if (members) {
                    for (const { start, end, property } of members)
                        body.overwrite(start, end, localOf(property.name));
                    continue;
                }
                imported.isPassed = true;
                params.push(binding.local.name);
                args.push(imported.namespace);
            }
        }
        else if (statement.type === "ExportNamedDeclaration") {
            for (const binding of statement.specifiers) {
                localsByName[exportNameOf(binding.exported)] = exportNameOf(binding.local);
            }
        }
        else
            continue;
        body.remove(statement.start, statement.end);
    }
    for (const { id, binding } of inlined.scopes.root.unresolved) {
        if (binding ||
            !(id.name in module.scopes.root.bindings) ||
            params.includes(id.name))
            continue;
        params.push(id.name);
        args.push(`globalThis.${id.name}`);
    }
    return `((${params.join(", ")}) => {\n${body.toString().trim()}\n${names.length ? `return { ${names.map(name => `${JSON.stringify(name)}: ${localsByName[name]}`).join(", ")} }\n` : ""}})(${args.join(", ")})`;
};
const membersReadOf = (module, local) => {
    const members = [];
    for (const { id } of module.scopes.root.bindings[local].references) {
        const member = id.parent;
        if (member?.type !== "MemberExpression" ||
            member.computed ||
            member.object !== id)
            return;
        members.push(member);
    }
    return members;
};
// a comment between declarators can hold a comma
export const commaAfter = (source, from) => {
    for (let i = from;; i++) {
        if (source[i] === ",")
            return i;
        if (source.startsWith("//", i))
            i = source.indexOf("\n", i);
        else if (source.startsWith("/*", i))
            i = source.indexOf("*/", i) + 1;
    }
};
export const firstStatementOf = (program) => program.body.find(statement => statement.type !== "ExpressionStatement" || !statement.directive);
const runsNothing = (statement) => {
    const declaration = statement.type === "ExportNamedDeclaration" ?
        statement.declaration
        : statement;
    if (!declaration)
        return true;
    switch (declaration.type) {
        case "FunctionDeclaration":
        case "TSDeclareFunction":
        case "TSInterfaceDeclaration":
        case "TSTypeAliasDeclaration":
            return true;
        case "VariableDeclaration":
            return declaration.declarations.every(({ init }) => init?.type === "Literal");
        default:
            return false;
    }
};
const isImport = (statement) => statement.type === "ImportDeclaration" ||
    statement.type === "ExportAllDeclaration" ||
    (statement.type === "ExportNamedDeclaration" && !!statement.source);
// where imports a module's code reads are written: after those it starts
// with, or its directives or hashbang. A bundler hoists imports, but
// TypeScript compiling to CommonJS ahead of it requires each where it stands,
// so one written after code that reads it is required too late
export const importsEndOf = (program) => {
    let end = program.hashbang?.end ?? 0;
    for (const statement of program.body) {
        if (isImport(statement) ||
            (statement.type === "ExpressionStatement" && statement.directive))
            end = statement.end;
        else if (!runsNothing(statement))
            break;
    }
    return end;
};
// a module's top-level declarations of a type by a name, e.g. the
// `export type Shape = typeof Shape.infer` beside `export const Shape =
// type(...)`. TypeScript merges a type with a const of its name, but not with
// an import: once the const is an import of its validator, a transpiler like
// SWC's reads `export { Shape }` as the type's and erases it with the import,
// leaving the module with no exports. Its writer removes them with the const,
// as erasing types would
export const typeDeclarationsNamed = (program, name) => program.body.filter(statement => {
    const declaration = statement.type === "ExportNamedDeclaration" ?
        statement.declaration
        : statement;
    return ((declaration?.type === "TSTypeAliasDeclaration" ||
        declaration?.type === "TSInterfaceDeclaration") &&
        declaration.id.name === name);
});
// writes imports where the module's code can read them
export const writeImportsAhead = (s, program, imports, at = importsEndOf(program)) => {
    if (!imports)
        return;
    const lineEnd = s.original.indexOf("\n", at);
    const rest = s.original.slice(at, lineEnd === -1 ? undefined : lineEnd);
    // minified code can continue the import's line
    s.prependLeft(at, rest.trim() ? `${imports}\n` : imports);
};
// entries whose exports only sites read, so a standalone build drops them
const prunedSpecifiers = [
    "arktype",
    "arktype/codecs",
    "arktype/graph"
];
// whether a span is replaced by a folded site rather than surviving in one of
// its kept runtime holes (accounting for nested folded sites inside holes)
export const isErased = (span, folded, kept) => {
    let innerFolded;
    for (const candidate of folded) {
        if (contains(candidate, span) &&
            (!innerFolded || contains(innerFolded, candidate)))
            innerFolded = candidate;
    }
    if (!innerFolded)
        return false;
    for (const hole of kept) {
        if (contains(hole, span) &&
            contains(innerFolded, hole) &&
            (hole.start !== innerFolded.start || hole.end !== innerFolded.end))
            return false;
    }
    return true;
};
// an import only folded sites read becomes e.g. `import "arktype"`, as does
// arktype's export imported through a module re-exporting it, which no type
// stripping drops and may be one arktype/runtime lacks. Returns each written bare
// or dropped, as one written bare imports its module
export const pruneArktypeImports = (module, folded, kept, s, importsArktype) => {
    const pruned = new Set();
    // e.g. `import "arktype"`, written once however many imports it replaces
    const bare = new Set();
    for (const statement of module.program.body) {
        if (statement.type !== "ImportDeclaration" ||
            statement.importKind === "type")
            continue;
        const isArktype = prunedSpecifiers.includes(statement.source.value);
        const keptSpecifiers = statement.specifiers.filter(specifier => {
            const references = module.scopes.bindingsById.get(specifier.local)?.references ?? [];
            return (references.some(({ id }) => !isErased(id, folded, kept)) ||
                (!isArktype &&
                    (specifier.type !== "ImportSpecifier" ||
                        specifier.importKind === "type" ||
                        !importsArktype(specifier, references.length > 0))));
        });
        if (keptSpecifiers.length === statement.specifiers.length)
            continue;
        if (!keptSpecifiers.length)
            pruned.add(statement);
        if (keptSpecifiers.length || !bare.has(statement.source.value)) {
            if (!keptSpecifiers.length)
                bare.add(statement.source.value);
            s.overwrite(statement.start, statement.source.end, writeImport(keptSpecifiers, statement.source.value, module));
            continue;
        }
        // the line break before it goes too, keeping what's written around it
        const start = s.original[statement.start - 1] === "\n" ?
            statement.start - 1
            : statement.start;
        s.overwrite(start, statement.end, "", { contentOnly: true });
    }
    return pruned;
};
// a re-export of what arktype/runtime lacks fails to link, though what imports
// it reads it only in sites, so it's dropped; a read outside one is refused there
export const pruneArktypeReexports = (module, s, isRuntimeExport) => {
    for (const statement of module.program.body) {
        if (statement.type !== "ExportNamedDeclaration" ||
            statement.source?.value !== "arktype" ||
            statement.exportKind === "type")
            continue;
        const kept = statement.specifiers.filter(({ local, exportKind }) => exportKind === "type" || isRuntimeExport(exportNameOf(local)));
        if (kept.length === statement.specifiers.length)
            continue;
        s.overwrite(statement.start, statement.source.end, kept.length ?
            `export { ${kept.map(specifier => module.textOf(specifier)).join(", ")} } from "arktype"`
            : `import "arktype"`);
    }
};
// TypeScript drops imports only folded sites read, so re-add them bare, ahead of
// a validator's imports written after them, as they may run the config module
export const keepImportedModules = (module, folded, kept, passed, pruned, s) => {
    for (const statement of module.program.body) {
        if (statement.type !== "ImportDeclaration" ||
            prunedSpecifiers.includes(statement.source.value) ||
            pruned.has(statement) ||
            statement.importKind === "type")
            continue;
        const values = statement.specifiers.filter(specifier => specifier.type !== "ImportSpecifier" || specifier.importKind !== "type");
        const bindings = values.flatMap(specifier => module.scopes.bindingsById.get(specifier.local) ?? []);
        const references = bindings.flatMap(binding => binding.references);
        if (references.length &&
            references.every(({ id }) => isErased(id, folded, kept)) &&
            !bindings.some(binding => passed.includes(binding))) {
            s.prependRight(statement.start, `import ${module.textOf({ start: statement.source.start, end: statement.end })}\n`);
        }
    }
};
const writeImport = (specifiers, source, module) => {
    const clauses = [];
    const named = [];
    for (const specifier of specifiers) {
        if (specifier.type === "ImportSpecifier")
            named.push(module.textOf(specifier));
        else
            clauses.push(module.textOf(specifier));
    }
    if (named.length)
        clauses.push(`{ ${named.join(", ")} }`);
    return clauses.length ?
        `import ${clauses.join(", ")} from ${JSON.stringify(source)}`
        : `import ${JSON.stringify(source)}`;
};
