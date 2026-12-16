import { readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { gzipSync } from "node:zlib";
import { visitorKeys } from "oxc-parser";
import { SourceModule } from "./module.js";
import { typeKeys } from "./scope.js";
import { compactedOf, minifiedLengthKeepingStrings, minifiedLengthOf, runtimeReadsOf } from "./smaller.js";
import { strategyOfSpecifier } from "./strategies.js";
// resolved as the precompiler's own arktype resolves it
let runtimeFile;
const runtimeFileOf = () => (runtimeFile ??= resolvedFileOf("arktype/runtime", import.meta.url));
/** about the length a minifier leaves of modules and the runtime they read */
export const minifiedSizeOf = ({ code, modules }) => {
    const text = [code, ...Object.values(modules)].join("\n");
    return (minifiedLengthOf(text) +
        reachedLengthOf(runtimeFileOf(), runtimeReadsOf(text)));
};
/**
 * about the length a minifier leaves of a program: its code, and what that
 * reaches of its modules and the runtime, each declaration once, as a bundler
 * drops what nothing reads, like the Apply of a validator read only for
 * allows. And about what gzip leaves of that, which is what a browser
 * downloads: of one text where the program is one chunk, or where its sites
 * load apart, of each site with what it alone reaches, and of what more
 * than one share, as a bundler splits them into chunks each gzipped alone.
 * Compiled code gzips small for repeating itself, which it does only within
 * a chunk: gzipped as one text, a page's compiled code is counted as
 * repeating every other page's
 */
export const programSizesOf = (written, loadsApart = false) => {
    const { code, codeText, reached, sites } = programReachOf(written);
    let min = code;
    for (const declared of reached)
        min += declared.length;
    if (!loadsApart) {
        let text = codeText;
        for (const declared of reached)
            text += declared.text + "\n";
        return { min, gzip: gzippedLengthOf(text) };
    }
    const readers = new Map();
    for (const site of sites) {
        for (const declared of site.reached)
            readers.set(declared, (readers.get(declared) ?? 0) + 1);
    }
    let gzip = 0;
    for (const site of sites) {
        let text = site.code;
        for (const declared of site.reached)
            if (readers.get(declared) === 1)
                text += declared.text + "\n";
        gzip += gzippedLengthOf(text);
    }
    let shared = "";
    for (const declared of reached)
        if (readers.get(declared) !== 1)
            shared += declared.text + "\n";
    return { min, gzip: gzip + gzippedLengthOf(shared) };
};
const gzippedLengthOf = (code) => gzipSync(compactedOf(code)).length;
/**
 * about how many times the length of arktype a minifier leaves of a program's
 * validators and the runtime they read: more than once, and the program is
 * larger precompiled than creating its Types as it runs. A module one
 * function replaced, declaring its unit there, is still written, and isn't counted
 */
export const validatorsToArktypeOf = (written, replaced) => {
    let validators = 0;
    // what a key or marker chose a strategy for is as its program asked, so
    // only what the build's own options write is weighed
    for (const declared of programReachOf(written, true).reached) {
        // a program's module is read as `\0<program>:<specifier>`
        const { id } = declared.module;
        if (!id.startsWith("\0") || !replaced.has(id.slice(id.indexOf(":") + 1)))
            validators += textLengthOf(declared);
    }
    return validators / arktypeSizeOf();
};
// what a bundle that isn't precompiled holds of arktype, as `type` reaches
// nearly each of its declarations
let arktypeSize;
const arktypeSizeOf = () => {
    if (arktypeSize === undefined) {
        arktypeSize = 0;
        const file = resolvedFileOf("arktype", import.meta.url);
        for (const declared of reachedBy(file, ["type"]))
            arktypeSize += textLengthOf(declared);
        arktypeSize *= sourceToWritten;
    }
    return arktypeSize;
};
// a declaration's length with each string's text, as two programs compared
// may differ in how much of each is messages
const textLengthOf = (declared) => (declared.textLength ??= minifiedLengthKeepingStrings(declared.text));
// what the estimate leaves of arktype's source, next to what a minifier does,
// over what it leaves of the code a build writes, whose names are short
// already. Measured on esbuild and webpack bundles of 400 to 1600 number
// ranges, and on a Next.js app of 231 validators with a message for each field
const sourceToWritten = 1.4;
// a program's code's length, and what that reaches of its modules and the
// runtime, from every validator or only those its program chose no strategy for
const programReachOf = (written, unchosenOnly = false) => {
    const program = `\0${++programs}:`;
    for (const id in written) {
        for (const specifier in written[id].modules)
            virtualSources.set(program + specifier, written[id].modules[specifier]);
    }
    let length = 0;
    let text = "";
    const reached = new Set();
    const sites = [];
    try {
        for (const id in written) {
            const { code } = written[id];
            length += minifiedLengthOf(code);
            text += code;
            const site = moduleAt(program + id, code);
            const siteReach = { code, reached: new Set() };
            const chosen = unchosenOnly ? (written[id].chosen ?? []) : undefined;
            for (const declared of reachedBy(site.id, importedNamesOf(site, chosen))) {
                reached.add(declared);
                siteReach.reached.add(declared);
            }
            sites.push(siteReach);
        }
    }
    finally {
        for (const file in modulesByFile)
            if (file.startsWith(program))
                forget(file);
        for (const file of virtualSources.keys())
            if (file.startsWith(program))
                virtualSources.delete(file);
    }
    const codeText = text;
    for (const declared of reached)
        text += declared.text;
    for (const declared of reachedBy(runtimeFileOf(), runtimeReadsOf(text)))
        reached.add(declared);
    return { code: length, codeText, reached, sites };
};
// a program's modules, read by the specifiers its code imports them by
const virtualSources = new Map();
let programs = 0;
// what a site imports from a program's modules, each by its local name, but
// for what its program chose a strategy for, where those are named: what
// another strategy's modules declare, and the build's own a site reads by one
// of those locals
const importedNamesOf = (site, chosen) => Object.keys(site.scopes.root.bindings).filter(name => {
    const binding = site.scopes.root.bindings[name];
    if (binding.kind !== "import")
        return false;
    const id = declaredAs(binding)?.module.id;
    if (!id?.startsWith("\0"))
        return false;
    return (!chosen ||
        (!chosen.includes(name) &&
            !strategyOfSpecifier(id.slice(id.indexOf(":") + 1))));
});
const forget = (file) => {
    const { bindings } = modulesByFile[file].scopes.root;
    for (const name in bindings)
        declaredByBinding.delete(bindings[name]);
    delete modulesByFile[file];
};
/**
 * about the length a minifier leaves of the declarations a module's exports
 * reach through its imports, private helpers too, each counted once
 */
export const reachedLengthOf = (file, names) => {
    let length = 0;
    for (const declared of reachedBy(file, names))
        length += declared.length;
    return length;
};
/** what minifiedSizeOf counts of the runtime, for code that can't read it */
export const runtimeReachesOf = (names) => {
    const indices = new Map();
    const lengths = [];
    const reached = {};
    for (const name of names) {
        reached[name] = [...reachedBy(runtimeFileOf(), [name])].map(declared => {
            let index = indices.get(declared);
            if (index === undefined)
                indices.set(declared, (index = lengths.push(declared.length) - 1));
            return index;
        });
    }
    return { lengths, reached };
};
/**
 * the names of the declarations a module's exports reach that read themselves
 * through another. A minifier that counts references, as Next.js 16.0's does
 * through a chunk holding a direct eval, drops none of them once nothing else
 * reads one, nor anything they reach
 */
export const reachedCyclesOf = (file, names) => {
    const cyclic = [];
    for (const declared of reachedBy(file, names)) {
        const reached = new Set();
        for (const read of readsOf(declared))
            reachFrom(read, reached);
        if (reached.has(declared))
            cyclic.push(declared.binding.name);
    }
    return cyclic.sort();
};
/** those of the runtime */
export const runtimeCyclesOf = (names) => reachedCyclesOf(runtimeFileOf(), names);
const reachedBy = (file, names) => {
    const reached = new Set();
    for (const name of names) {
        const declared = exportedBy(file, name) ?? localOf(file, name);
        if (declared)
            reachFrom(declared, reached);
    }
    return reached;
};
const reachFrom = (declared, reached) => {
    if (reached.has(declared))
        return;
    reached.add(declared);
    for (const read of readsOf(declared))
        reachFrom(read, reached);
};
const localOf = (file, name) => {
    const binding = file && modulesByFile[file]?.scopes.root.bindings[name];
    return binding ? declaredAs(binding) : undefined;
};
const modulesByFile = {};
const declaredByBinding = new Map();
const moduleAt = (file, source) => {
    if (modulesByFile[file])
        return modulesByFile[file];
    const module = (modulesByFile[file] = new SourceModule(file, source ?? virtualSources.get(file) ?? readFileSync(file, "utf8"), file));
    const { bindings } = module.scopes.root;
    // each name a pattern declares is one declaration, counted once
    const byDeclaration = new Map();
    for (const name in bindings) {
        const binding = bindings[name];
        let declared = byDeclaration.get(binding.declaration);
        if (!declared) {
            const text = javaScriptOf(module, binding.declaration);
            declared = { binding, module, text, length: minifiedLengthOf(text) };
            byDeclaration.set(binding.declaration, declared);
        }
        declaredByBinding.set(binding, declared);
    }
    return module;
};
const resolvedFileOf = (specifier, importer) => {
    // a program's module, as its code imports it
    if (importer.startsWith("\0")) {
        const program = importer.slice(0, importer.indexOf(":") + 1);
        if (virtualSources.has(program + specifier))
            return program + specifier;
        importer = import.meta.url;
    }
    if (isBuiltin(specifier))
        return;
    try {
        const resolved = createRequire(importer).resolve(specifier);
        return isBuiltin(resolved) ? undefined : resolved;
    }
    catch {
        // e.g. a package without a require condition, whose code isn't counted
        return;
    }
};
const exportedBy = (file, name) => {
    if (!file)
        return;
    const { scopes } = moduleAt(file);
    const entry = scopes.exportsByName[name];
    if (entry?.kind === "binding")
        return declaredAs(entry.binding);
    if (entry?.kind === "reexport")
        return exportedBy(resolvedFileOf(entry.specifier, file), entry.name);
    if (entry)
        return;
    for (const specifier of scopes.starExports) {
        const declared = exportedBy(resolvedFileOf(specifier, file), name);
        if (declared)
            return declared;
    }
};
const declaredAs = (binding) => {
    const declared = declaredByBinding.get(binding);
    if (!declared || binding.kind !== "import")
        return declared;
    const specifier = binding.declaration;
    // a namespace import's module isn't counted
    if (specifier.type !== "ImportSpecifier" ||
        specifier.parent?.type !== "ImportDeclaration")
        return;
    return exportedBy(resolvedFileOf(specifier.parent.source.value, declared.module.id), specifier.imported.type === "Identifier" ?
        specifier.imported.name
        : specifier.imported.value);
};
const readsOf = (declared) => {
    if (declared.reads)
        return declared.reads;
    const { binding, module } = declared;
    const { start, end } = binding.declaration;
    const reads = (declared.reads = []);
    for (const reference of module.scopes.references) {
        const read = reference.binding;
        if (read &&
            read !== binding &&
            read.scope === module.scopes.root &&
            reference.id.start >= start &&
            reference.id.end <= end) {
            const readDeclared = declaredAs(read);
            if (readDeclared)
                reads.push(readDeclared);
        }
    }
    return reads;
};
// a runtime read from source, as in this repo, is minified once its types are stripped
const javaScriptOf = (module, declaration) => {
    const code = module.textOf(declaration);
    if (!/\.[cm]?tsx?$/.test(module.id))
        return code;
    const chars = code.split("");
    const blank = ({ start, end }) => {
        for (let i = start; i < end; i++)
            chars[i - declaration.start] = " ";
    };
    const visit = (node) => {
        if ((node.type === "PropertyDefinition" && node.declare) ||
            node.type === "TSIndexSignature" ||
            node.type === "TSDeclareFunction" ||
            node.type.startsWith("TSAbstract"))
            return blank(node);
        for (const k of visitorKeys[node.type] ?? []) {
            const child = node[k];
            for (const item of Array.isArray(child) ? child : [child]) {
                if (!item)
                    continue;
                if (k in typeKeys)
                    blank(item);
                else
                    visit(item);
            }
        }
    };
    visit(declaration);
    return chars.join("");
};
