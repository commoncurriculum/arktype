import { hashOf } from "arktype/util";
import { cellPrefix, heldSpecifier } from "arktype/internal/standalone.ts";
import MagicString from "magic-string";
import { memberNameOf } from "./graph.js";
import { prefixOf, pureAnnotationOf, renamedOf, statementOf, virtualSource } from "./link.js";
import { parseCode, SourceModule } from "./module.js";
import { typeDeclarationsNamed, writeImportsAhead } from "./output.js";
import { exportNameOf, isWriteTarget, loadedSourceOf, ModuleScopes, unwrapExpression, walk } from "./scope.js";
import { minifiedLengthOf } from "./smaller.js";
// declares a one-chunk bundle's units in one function: V8 inlines a call
// through its constant, not through a module variable a bundler writes as a var
export const flattenBundle = (sites, modules, program, whereSmaller = true) => {
    const parsed = new Map();
    for (const specifier in modules) {
        parsed.set(specifier, new SourceModule(`${specifier}.js`, modules[specifier], specifier));
    }
    for (const id in sites)
        parsed.set(id, new SourceModule(id, sites[id], id));
    if ([...parsed.values()].some(module => module.parseErrors.length))
        return;
    // a site as written, the rest as the scan read them
    const bundled = new Map(parsed);
    for (const module of program.modules)
        if (!bundled.has(module.id))
            bundled.set(module.id, module);
    const keptIn = (modules, skipped) => keptCodeOf(modules, program, skipped);
    const kept = keptIn(bundled);
    const units = unitsOf(modules, parsed, kept);
    if (!units)
        return;
    const creationsBySite = creationsIn(sites, parsed, units, kept);
    const creations = [...creationsBySite.values()].flat();
    const flat = writeFlat(units, creations);
    if (!flat)
        return;
    const specifier = `~arktype/${hashOf(flat.code)}`;
    const flattened = new Set(units.map(unit => unit.specifier));
    // a flattened unit is read from the function's module
    const read = new Set(creations.map(creation => creation.name));
    const created = new Map([...creationsBySite].map(([id, creations]) => [parsed.get(id), creations]));
    const readKept = creations.length ? keptIn(bundled, created) : kept;
    const repointed = new Map();
    for (const [key, module] of parsed) {
        if (flattened.has(key))
            continue;
        const edits = repointedIn(module, flattened, flat.exported, specifier, read, binding => readKept.reads(binding));
        if (!edits)
            return;
        if (edits.length)
            repointed.set(key, edits);
    }
    if (!read.size)
        return;
    // as a minifier writes them, flat only where it's smaller
    const unflattened = [
        ...units.flatMap(unit => unit.declarations.map(d => unit.module.source.slice(d.start, d.end))),
        ...new Set(creations.map(creation => creation.creator)),
        ...creations.flatMap(creation => creation.args.filter(arg => arg.startsWith("(")))
    ];
    if (whereSmaller &&
        minifiedLengthOf(flat.write([...read])) >=
            minifiedLengthOf(unflattened.join("\n")))
        return;
    const codes = { ...modules };
    for (const key of flattened)
        delete codes[key];
    codes[specifier] = flat.writeModule([...read]);
    const edit = (module, edits, rename) => {
        let s;
        for (const { start, end, imports } of edits) {
            s ??= new MagicString(module.source);
            s.overwrite(start, end, writeImports(imports, rename));
        }
        for (const match of module.source.matchAll(virtualSource)) {
            const target = rename(match[1]);
            if (target === match[1] ||
                edits.some(({ start, end }) => start <= match.index && match.index < end))
                continue;
            s ??= new MagicString(module.source);
            s.overwrite(match.index, match.index + match[0].length, JSON.stringify(target));
        }
        return s;
    };
    for (const [key, edits] of repointed) {
        if (key in codes)
            codes[key] = edit(parsed.get(key), edits, unrenamed).toString();
    }
    const renamed = renamedOf(codes, modules);
    if (!renamed)
        return;
    const rename = (specifier) => renamed[specifier] ?? specifier;
    const bundle = {
        sites: {},
        modules: { ...modules },
        replaced: [
            ...flattened,
            ...Object.keys(renamed).filter(key => key in modules)
        ],
        rewrite: (id, code, written) => {
            if (!bundled.has(id))
                return;
            const site = new SourceModule(id, code, id);
            const added = new Map();
            for (const key in written) {
                if (!parsed.has(key))
                    added.set(key, new SourceModule(`${key}.js`, written[key], key));
            }
            if ([site, ...added.values()].some(module => module.parseErrors.length))
                return;
            const rewrittenParsed = new Map([...parsed, ...added]).set(id, site);
            const rewritten = new Map([...bundled, ...added]).set(id, site);
            const keptAsRewritten = keptIn(rewritten);
            const scanned = creationsBySite.get(id) ?? [];
            // a creation is the function's only where the scan found it here
            const creations = (creationsIn({ [id]: code }, rewrittenParsed, units, keptAsRewritten).get(id) ?? []).filter(creation => scanned.some(c => createsSame(c, creation, flat.unwrapped)));
            const readAsRewritten = keptIn(rewritten, new Map(created).set(site, creations));
            // kept code reads a unit's own module only where the scan's did, or
            // where what it writes reads it from the function
            for (const [key, module] of rewrittenParsed) {
                const isWritten = module === site || added.has(key);
                for (const statement of module.program.body) {
                    if (statement.type !== "ImportDeclaration" ||
                        !flattened.has(statement.source.value))
                        continue;
                    for (const imported of statement.specifiers) {
                        const binding = module.scopes.root.bindings[imported.local.name];
                        if (readAsRewritten.reads(binding) &&
                            (isWritten ?
                                imported.type !== "ImportSpecifier" ||
                                    !flat.exported.has(`${statement.source.value}\0${exportNameOf(imported.imported)}`)
                                : !readKept.reads(binding)))
                            return;
                    }
                }
            }
            const reads = new Set();
            const codes = {};
            for (const [key, module] of added) {
                const edits = repointedIn(module, flattened, flat.exported, specifier, reads, binding => readAsRewritten.reads(binding));
                if (!edits)
                    return;
                codes[key] = edit(module, edits, rename)?.toString() ?? module.source;
            }
            // read where it's left, as the function makes each creation in its place
            const edits = repointedIn(site, flattened, flat.exported, specifier, reads, binding => !binding.references.every(({ id }) => creations.some(c => c.start <= id.start && id.start < c.end)), true);
            // the function's module exports only what its scan read
            if (!edits || [...reads].some(name => !read.has(name)))
                return;
            // a module it writes anew is named for what it reads
            const renamedAdded = renamedOf(codes, written);
            if (!renamedAdded)
                return;
            const renameAdded = (specifier) => renamedAdded[specifier] ?? rename(specifier);
            const modules = {};
            for (const key in codes) {
                modules[renameAdded(key)] = codes[key].replace(virtualSource, (_, imported) => JSON.stringify(renameAdded(imported)));
            }
            return {
                ...flatSiteOf(site, edit(site, edits, renameAdded), creations, keptAsRewritten, rename(specifier), flat.unwrapped),
                modules
            };
        }
    };
    for (const key in codes) {
        bundle.modules[rename(key)] = codes[key].replace(virtualSource, (_, imported) => JSON.stringify(rename(imported)));
    }
    for (const id in sites) {
        bundle.sites[id] = flatSiteOf(parsed.get(id), edit(parsed.get(id), repointed.get(id) ?? [], rename), creationsBySite.get(id) ?? [], kept, rename(specifier), flat.unwrapped);
    }
    return bundle;
};
// whether code the bundler keeps reads a module the function replaced, as a
// module another plugin rewrote may where it reads a validator its scan didn't
export const readsReplaced = (modules, program, replaced) => {
    const kept = keptCodeOf(modules, program);
    return replaced.some(specifier => {
        const module = modules.get(specifier);
        return !!module && kept.readsFrom(module);
    });
};
const keptCodeOf = (modules, program, skipped) => {
    const kept = new KeptCode(modules, program.resolve, skipped);
    for (const module of modules.values())
        kept.keepRead(module);
    for (const id of program.entries) {
        const entry = modules.get(id);
        if (entry)
            kept.keepExports(entry);
    }
    return kept;
};
// a site importing what it creates from the flat module, without the
// annotations on what it kept
const flatSiteOf = (site, s, created, kept, specifier, unwrapped) => {
    const source = JSON.stringify(specifier);
    for (const [start, end] of keptAnnotationsIn(site, kept)) {
        if (created.some(creation => creation.start <= start && end <= creation.end))
            continue;
        s ??= new MagicString(site.source);
        s.remove(start, end);
    }
    const prefix = prefixOf(site.source, site.id);
    for (const { start, end, name, declared } of created) {
        s ??= new MagicString(site.source);
        // an import, which a bundler doesn't write as a variable holding another
        if (declared) {
            s.overwrite(declared.start, declared.end, `import { ${name} as ${declared.name} } from ${source}\n${declared.exported ? `export { ${declared.name} }\n` : ""}`);
            // a read of its one member reads the validator it is
            if (unwrapped.has(name)) {
                for (const [start, end] of declared.memberReads.spans)
                    s.remove(start, end);
            }
            for (const { start, end } of typeDeclarationsNamed(site.program, declared.name))
                s.remove(start, end);
        }
        else {
            const local = `${prefix}_${name}`;
            s.overwrite(start, end, local);
            writeImportsAhead(s, site.program, `\nimport { ${name} as ${local} } from ${source}`);
        }
    }
    return s ?
        { code: s.toString(), map: s.generateMap({ hires: "boundary" }) }
        : { code: site.source, map: undefined };
};
const unrenamed = (specifier) => specifier;
const creationsIn = (sites, parsed, units, kept) => {
    const result = new Map();
    const declaredIn = new Map(units.map(unit => [unit.specifier, unit]));
    const originOf = (binding) => {
        if (binding?.kind !== "import")
            return;
        const specifier = binding.declaration;
        if (specifier.type !== "ImportSpecifier" ||
            specifier.parent?.type !== "ImportDeclaration")
            return;
        const source = specifier.parent.source.value;
        const target = parsed.get(source);
        const entry = target?.scopes.exportsByName[exportNameOf(specifier.imported)];
        if (entry?.kind !== "binding")
            return;
        return entry.binding.kind === "import" ?
            originOf(entry.binding)
            : [source, entry.binding.name];
    };
    const callsOf = new Map();
    for (const module of parsed.values()) {
        for (const binding of Object.values(module.scopes.root.bindings)) {
            const origin = originOf(binding);
            if (!origin)
                continue;
            const key = origin.join("\0");
            const calls = binding.references.filter(reference => reference.id.parent?.type !== "ExportSpecifier" &&
                kept.statements.has(statementOf(reference.id))).length;
            callsOf.set(key, (callsOf.get(key) ?? 0) + calls);
        }
    }
    const names = new Set();
    for (const id in sites) {
        const module = parsed.get(id);
        const creations = [];
        for (const { statement, declaration, call } of keptCallsIn(module, kept)) {
            if (call.callee.type !== "Identifier" ||
                !call.arguments.length ||
                !call.arguments.every(arg => arg.type === "Identifier"))
                continue;
            // a creation the precompiler marks pure runs the same anywhere
            const annotation = pureAnnotationOf(module.source, call);
            if (!annotation)
                continue;
            const bindingOf = (id) => module.scopes.root.bindings[id.name];
            const creator = originOf(bindingOf(call.callee));
            const args = call.arguments.map(arg => originOf(bindingOf(arg)));
            const fn = creator && creatorFnOf(parsed.get(creator[0]));
            // a unit by its name, a function nothing else reads by its text
            const written = args.map(arg => {
                if (!arg)
                    return;
                if (declaredIn
                    .get(arg[0])
                    ?.declarations.some(d => declaredNameOf(d) === arg[1]))
                    return arg[1];
                const passed = callsOf.get(arg.join("\0")) === 1 && creatorFnOf(parsed.get(arg[0]));
                // parenthesized, so it compiles as it loads
                return passed && `(${passed})`;
            });
            if (!fn || written.some(arg => !arg))
                continue;
            const isShared = callsOf.get(creator.join("\0")) !== 1;
            // named for what it's created of where its creator creates others
            const name = `${(isShared ? args[0] : creator)[1]}Validator`;
            if (names.has(name))
                continue;
            names.add(name);
            const [declarator] = declaration.declarations;
            creations.push({
                start: call.start - annotation.length,
                end: call.end,
                name,
                creator: fn,
                shared: isShared ? creator[1] : undefined,
                args: written,
                declared: (declaration.kind === "const" &&
                    declaration.declarations.length === 1 &&
                    declarator.id.type === "Identifier" &&
                    unwrapExpression(declarator.init) === call) ?
                    {
                        start: statement.start,
                        end: statement.end,
                        name: declarator.id.name,
                        exported: statement !== declaration,
                        memberReads: statement === declaration ?
                            memberReadsOf(module.scopes.root.bindings[declarator.id.name])
                            : undefined
                    }
                    : undefined
            });
        }
        if (creations.length)
            result.set(id, creations);
    }
    return result;
};
const isHeldCall = (call, module) => {
    const binding = call.callee.type === "Identifier" ?
        module.scopes.root.bindings[call.callee.name]
        : undefined;
    const statement = binding?.kind === "import" && binding.declaration.parent;
    return (!!statement &&
        statement.type === "ImportDeclaration" &&
        statement.source.value === heldSpecifier);
};
const keptCallsIn = (module, kept) => {
    const result = [];
    for (const statement of module.program.body) {
        const declaration = statement.type === "ExportNamedDeclaration" ?
            statement.declaration
            : statement;
        if (declaration?.type !== "VariableDeclaration" ||
            !kept.statements.has(statement))
            continue;
        for (const { init } of declaration.declarations) {
            const call = init && unwrapExpression(init);
            if (call?.type !== "CallExpression")
                continue;
            // a validator held with what sets the cells it reads
            const held = call.arguments[0];
            result.push({
                statement,
                declaration,
                call: isHeldCall(call, module) && held?.type === "CallExpression" ?
                    held
                    : call
            });
        }
    }
    return result;
};
// if it reads only units and runtime members that don't change after load, as configuration may
const creatorFnOf = (module) => {
    if (!isUnitModule(module))
        return;
    const declarations = module.program.body.filter(statement => statement.type === "VariableDeclaration");
    if (declarations.length !== 1 ||
        declarations[0].type !== "VariableDeclaration")
        return;
    const init = declarations[0].declarations[0].init;
    if (init.type !== "ArrowFunctionExpression" ||
        init.body.type !== "BlockStatement" ||
        importsOf(module).some(source => source !== runtimeSource))
        return;
    const text = module.source.slice(init.start, init.end);
    return /\bruntime\.(?:runtimeConfig|holdHoles)\b/.test(text) ? undefined : (text);
};
// the member every read of a binding reads, as `.assert` or `.allows`
const memberReadsOf = (binding) => {
    let name;
    const spans = [];
    for (const { id } of binding.references) {
        const member = id.parent;
        const read = member?.type === "MemberExpression" && member.object === id ?
            memberNameOf(member)
            : undefined;
        if (typeof read !== "string" ||
            (name !== undefined && read !== name) ||
            isWriteTarget(member))
            return;
        name = read;
        spans.push([id.end, member.end]);
    }
    return name === undefined ? undefined : { name, spans };
};
// oxc's minifier keeps the annotations of creations kept code reads
const keptAnnotationsIn = (module, kept) => keptCallsIn(module, kept).flatMap(({ call }) => {
    const annotation = pureAnnotationOf(module.source, call);
    return annotation ? [[call.start - annotation.length, call.start]] : [];
});
// whether a rewritten site's creation is one its scan found, which the function makes
const createsSame = (scanned, rewritten, unwrapped) => scanned.name === rewritten.name &&
    scanned.creator === rewritten.creator &&
    scanned.shared === rewritten.shared &&
    scanned.args.length === rewritten.args.length &&
    scanned.args.every((arg, i) => arg === rewritten.args[i]) &&
    (!unwrapped.has(scanned.name) ||
        rewritten.declared?.memberReads?.name ===
            scanned.declared.memberReads.name);
const repointedIn = (module, flattened, exported, specifier, read, isRead, 
// whether it drops an import of the precompiler's that nothing reads, as
// a rewritten site's are read only where the function creates in its place
drops = false) => {
    const result = [];
    for (const statement of module.program.body) {
        if (statement.type !== "ImportDeclaration")
            continue;
        const source = statement.source.value;
        const flat = [];
        const kept = [];
        let dropped = false;
        for (const imported of statement.specifiers) {
            if (imported.type !== "ImportSpecifier") {
                // a unit read whole would be a copy of the function's
                if (flattened.has(source))
                    return;
                continue;
            }
            const name = exportNameOf(imported.imported);
            const local = imported.local.name;
            const named = name === local ? name : `${name} as ${local}`;
            const isReadHere = isRead(module.scopes.root.bindings[local]);
            // an import nothing kept reads links to the unit's own module
            if (isReadHere && exported.has(`${source}\0${name}`)) {
                read.add(name);
                flat.push(named);
            }
            else if (drops && !isReadHere && source.startsWith("~arktype/"))
                dropped = true;
            else
                kept.push(named);
        }
        if (!flat.length && !dropped)
            continue;
        result.push({
            start: statement.start,
            end: statement.end,
            imports: [
                ...(flat.length ? [[specifier, flat]] : []),
                ...(kept.length ? [[source, kept]] : [])
            ]
        });
    }
    return result;
};
const writeImports = (imports, rename) => imports
    .map(([specifier, names]) => `import { ${names.join(", ")} } from ${JSON.stringify(rename(specifier))}`)
    .join("\n");
// the code a bundler keeps, as it drops a pure declaration no kept code reads
class KeptCode {
    statements = new Set();
    imports = new Set();
    exports = new Set();
    modules;
    resolve;
    referencesIn = new Map();
    // spans whose references keep nothing, as the function makes them
    skipped;
    constructor(modules, resolve, skipped = new Map()) {
        this.modules = modules;
        this.resolve = resolve;
        this.skipped = skipped;
    }
    keepRead(module) {
        for (const statement of module.program.body) {
            if (statement.type === "ImportDeclaration" ||
                statement.type === "ExportAllDeclaration")
                continue;
            if (statement.type === "ExportNamedDeclaration") {
                if (statement.declaration &&
                    !isPure(statement.declaration, module.source))
                    this.keep(module, statement);
                continue;
            }
            // e.g. `export default T`, kept where an import reads it
            if (statement.type === "ExportDefaultDeclaration") {
                const { declaration } = statement;
                if (declaration.type !== "FunctionDeclaration" &&
                    !isPureExpression(declaration, module.source))
                    this.keep(module, statement);
                continue;
            }
            if (statement.type === "TSImportEqualsDeclaration" &&
                statement.moduleReference.type === "TSExternalModuleReference")
                this.keepLoaded(statement.moduleReference.expression, module);
            if (!isPure(statement, module.source))
                this.keep(module, statement);
        }
        // e.g. import() or require(), reading every export
        walk(module.program, node => {
            const loaded = loadedSourceOf(node);
            if (loaded)
                this.keepLoaded(loaded, module);
            return true;
        });
    }
    keepExports(module) {
        for (const name in module.scopes.exportsByName)
            this.keepExport(module, name);
        for (const specifier of module.scopes.starExports) {
            const target = this.targetOf(specifier, module);
            if (target)
                this.keepExports(target);
        }
    }
    keep(module, statement) {
        if (this.statements.has(statement))
            return;
        this.statements.add(statement);
        const skipped = this.skipped.get(module) ?? [];
        for (const reference of this.referencesOf(module).get(statement) ?? []) {
            const { start } = reference.id;
            if (!skipped.some(span => span.start <= start && start < span.end))
                this.keepBinding(module, reference.binding);
        }
    }
    reads(binding) {
        return !!binding && this.imports.has(binding);
    }
    readsFrom(module) {
        for (const key of this.exports)
            if (key.startsWith(`${module.id}\0`))
                return true;
        return false;
    }
    // a module loaded by a specifier it can't read may be any
    keepLoaded(specifier, module) {
        if (specifier.type === "Literal" && typeof specifier.value === "string") {
            const target = this.targetOf(specifier.value, module);
            if (target)
                this.keepExports(target);
        }
        else
            for (const loaded of this.modules.values())
                this.keepExports(loaded);
    }
    keepExport(module, name) {
        const key = `${module.id}\0${name}`;
        if (this.exports.has(key))
            return;
        this.exports.add(key);
        const entry = module.scopes.exportsByName[name];
        if (entry?.kind === "binding")
            return this.keepBinding(module, entry.binding);
        if (entry?.kind === "reexport" || entry?.kind === "namespace") {
            const target = this.targetOf(entry.specifier, module);
            if (!target)
                return;
            return entry.kind === "reexport" ?
                this.keepExport(target, entry.name)
                : this.keepExports(target);
        }
        if (entry)
            return this.keep(module, statementOf(entry.node));
        if (name === "default")
            return;
        for (const specifier of module.scopes.starExports) {
            const target = this.targetOf(specifier, module);
            if (target)
                this.keepExport(target, name);
        }
    }
    keepBinding(module, binding) {
        if (!binding || binding.scope !== module.scopes.root)
            return;
        if (binding.kind !== "import") {
            this.keep(module, statementOf(binding.declaration));
            return;
        }
        if (this.imports.has(binding))
            return;
        this.imports.add(binding);
        const specifier = binding.declaration;
        if (specifier.parent?.type !== "ImportDeclaration")
            return;
        const target = this.targetOf(specifier.parent.source.value, module);
        if (!target)
            return;
        if (specifier.type === "ImportSpecifier")
            this.keepExport(target, exportNameOf(specifier.imported));
        else if (specifier.type === "ImportDefaultSpecifier")
            this.keepExport(target, "default");
        else
            this.keepExports(target);
    }
    // a generated module by its specifier, another as the bundler resolves it
    targetOf(specifier, importer) {
        const id = this.modules.has(specifier) ?
            specifier
            : this.resolve(specifier, importer.id);
        return id === undefined ? undefined : this.modules.get(id);
    }
    referencesOf(module) {
        let result = this.referencesIn.get(module);
        if (result)
            return result;
        result = new Map();
        for (const reference of module.scopes.references) {
            const statement = statementOf(reference.id);
            const references = result.get(statement);
            if (references)
                references.push(reference);
            else
                result.set(statement, [reference]);
        }
        this.referencesIn.set(module, result);
        return result;
    }
}
// a unit module declares each value as one const, as isUnitModule checks
const declaredNameOf = (declaration) => declaration
    .declarations[0].id.name;
const isPure = (statement, source) => {
    switch (statement.type) {
        case "FunctionDeclaration":
        case "EmptyStatement":
            return true;
        case "VariableDeclaration":
            return statement.declarations.every(declarator => declarator.id.type === "Identifier" &&
                (!declarator.init || isPureExpression(declarator.init, source)));
    }
    return false;
};
const isPureExpression = (node, source) => {
    node = unwrapExpression(node);
    switch (node.type) {
        case "Literal":
        case "Identifier":
        case "ArrowFunctionExpression":
        case "FunctionExpression":
            return true;
        case "TemplateLiteral":
            return node.expressions.every(e => isPureExpression(e, source));
        case "ArrayExpression":
            return node.elements.every(e => !e || (e.type !== "SpreadElement" && isPureExpression(e, source)));
        // e.g. `schemas = { user: User }`, which a bundler drops with the
        // validators only it reads. A computed key other than a literal may call toString
        case "ObjectExpression":
            return node.properties.every(p => p.type === "Property" &&
                (!p.computed || p.key.type === "Literal") &&
                isPureExpression(p.value, source));
        case "CallExpression":
        case "NewExpression":
            return pureAnnotationOf(source, node) !== undefined;
    }
    return false;
};
// each after those it reads, or undefined where one can't be written into a function
const unitsOf = (modules, parsed, kept) => {
    const units = new Map();
    for (const specifier in modules) {
        const module = parsed.get(specifier);
        const declarations = module.program.body.filter(statement => statement.type === "VariableDeclaration" &&
            kept.statements.has(statement));
        if (declarations.length && isUnitModule(module))
            units.set(specifier, { specifier, module, declarations });
    }
    // a module of values, e.g. a template, gains nothing in the function unless
    // a unit there reads it
    const read = new Set([...units.values()]
        .filter(unit => unit.declarations.some(declaresUnit))
        .map(unit => unit.specifier));
    for (const specifier of read) {
        for (const source of importsOf(units.get(specifier).module))
            if (units.has(source))
                read.add(source);
    }
    for (const specifier of units.keys())
        if (!read.has(specifier))
            units.delete(specifier);
    // a unit reading a module other than a unit's can't read it in the function
    for (let dropped = true; dropped;) {
        dropped = false;
        for (const unit of units.values()) {
            if (importsOf(unit.module).some(source => source !== runtimeSource &&
                !source.startsWith(cellPrefix) &&
                !units.has(source))) {
                units.delete(unit.specifier);
                dropped = true;
            }
        }
    }
    const ordered = [];
    const state = new Map();
    const visit = (unit) => {
        if (state.get(unit.specifier) === "done")
            return true;
        if (state.get(unit.specifier) === "visiting")
            return false;
        state.set(unit.specifier, "visiting");
        for (const source of importsOf(unit.module)) {
            const read = units.get(source);
            if (read && !visit(read))
                return false;
        }
        state.set(unit.specifier, "done");
        ordered.push(unit);
        return true;
    };
    for (const unit of units.values())
        if (!visit(unit))
            return;
    // two modules declaring a name would declare it twice in one function
    const declared = new Set();
    for (const unit of ordered) {
        for (const name of Object.keys(unit.module.scopes.root.bindings)) {
            const binding = unit.module.scopes.root.bindings[name];
            if (binding.kind === "import")
                continue;
            if (declared.has(name))
                return;
            declared.add(name);
        }
    }
    return ordered;
};
const declaresUnit = (declaration) => {
    const init = declaration
        .declarations[0].init;
    return (init.type === "ArrayExpression" ||
        (init.type === "CallExpression" &&
            (init.callee.type === "Identifier" ||
                (init.callee.type === "ArrowFunctionExpression" &&
                    init.callee.params.length > 0))));
};
const runtimeSource = "arktype/runtime";
const importsOf = (module) => module.program.body.flatMap(statement => statement.type === "ImportDeclaration" ? [statement.source.value] : []);
// the runtime, units it reads by the names they declare, its declarations and their export
const isUnitModule = (module) => module.program.body.every(statement => {
    switch (statement.type) {
        case "ImportDeclaration":
            return statement.source.value === runtimeSource ?
                statement.specifiers.length === 1 &&
                    statement.specifiers[0].type === "ImportNamespaceSpecifier" &&
                    statement.specifiers[0].local.name === "runtime"
                : statement.source.value.startsWith("~arktype/") &&
                    statement.specifiers.every(specifier => specifier.type === "ImportSpecifier" &&
                        exportNameOf(specifier.imported) === specifier.local.name);
        case "VariableDeclaration":
            return (statement.kind === "const" &&
                statement.declarations.length === 1 &&
                statement.declarations[0].id.type === "Identifier" &&
                !!statement.declarations[0].init);
        case "ExportNamedDeclaration":
            return (!statement.source &&
                !statement.declaration &&
                statement.specifiers.every(specifier => exportNameOf(specifier.exported) === exportNameOf(specifier.local)));
    }
    return false;
});
const roles = ["Allows", "Apply", "Transform"];
// each unit's declaration, then each creation's, unless a name is declared twice
const unitTextsOf = (units, creations) => {
    const specifiersByName = new Map();
    const texts = [];
    for (const unit of units) {
        for (const declaration of unit.declarations) {
            texts.push(unit.module.source.slice(declaration.start, declaration.end));
            specifiersByName.set(declaredNameOf(declaration), unit.specifier);
        }
    }
    const created = new Set();
    const creators = new Set();
    for (const { name, creator, shared, args } of creations) {
        if (specifiersByName.has(name) || created.has(name))
            return;
        created.add(name);
        if (shared && specifiersByName.has(shared))
            return;
        if (shared && !creators.has(shared)) {
            creators.add(shared);
            texts.push(`const ${shared} = (${creator})`);
        }
        texts.push(`const ${name} = ${shared ?? `(${creator})`}(${args.join(", ")})`);
    }
    return { texts, specifiersByName, created };
};
const writeFlat = (units, creations) => {
    const unitTexts = unitTextsOf(units, creations);
    if (!unitTexts)
        return;
    const { texts, specifiersByName, created } = unitTexts;
    const inlined = withTemplatesInlined(texts.join("\n"));
    if (!inlined)
        return;
    const { code } = inlined;
    // an inlined template is no longer the function's to return
    for (const name of inlined.names)
        specifiersByName.delete(name);
    const { program, errors } = parseUnits(code);
    if (errors.length)
        return;
    const scopes = new ModuleScopes(program);
    const top = scopes.root.bindings;
    const templates = new Map();
    const declarations = program.body.map(statement => declarationOf(statement, scopes, templates, created));
    const factories = declarations.filter((d) => d.kind === "factory");
    if (!factories.length)
        return;
    const names = new Set();
    const globals = new Set();
    const bindingsNamed = new Map();
    const bindingsIn = new Map();
    for (const binding of new Set(scopes.bindingsById.values())) {
        names.add(binding.name);
        pushTo(bindingsNamed, binding.name, binding);
        pushTo(bindingsIn, binding.scope.node, binding);
    }
    for (const reference of scopes.references) {
        if (reference.binding)
            continue;
        names.add(reference.id.name);
        globals.add(reference.id.name);
    }
    const values = new Map();
    const holders = new Map();
    const fresh = (base) => {
        let name = base;
        for (let i = 1; names.has(name) || values.has(name); i++)
            name = `${base}$${i}`;
        names.add(name);
        return name;
    };
    const isFree = (name) => !values.has(name) && !(name in top) && !globals.has(name);
    // what a factory's parameter reads of the unit it's passed
    const memberReads = new Map();
    for (const d of factories) {
        for (const [i, param] of d.fn.params.entries()) {
            if (param.type !== "ObjectPattern")
                continue;
            const unit = d.call.arguments[i].name;
            for (const p of param.properties) {
                memberReads.set(scopes.bindingsById.get(p.value), `${unit}[${p.key.value}]`);
            }
        }
    }
    const membersOf = new Map();
    const nameMembers = (unit, length) => {
        const members = Array.from({ length }, (_, i) => {
            const name = `${unit}${roles[i] ?? i}`;
            // as the factories reading it name it
            const isRead = (bindingsNamed.get(name) ?? []).every(binding => memberReads.get(binding) === `${unit}[${i}]`);
            return isRead && isFree(name) ? name : fresh(name);
        });
        for (const member of members) {
            values.set(member, member);
            holders.set(member, member);
        }
        membersOf.set(unit, members);
        return members;
    };
    const wholeOf = (unit) => `[${membersOf.get(unit).join(", ")}]`;
    const s = new MagicString(code);
    const replace = (id, text) => {
        const parent = id.parent;
        const isShorthand = parent?.type === "Property" && parent.shorthand && parent.value === id;
        s.overwrite(id.start, id.end, isShorthand ? `${id.name}: ${text}` : text);
    };
    const flattenFactory = (d) => {
        const body = d.fn.body;
        const renamed = new Map();
        let aliases = "";
        // a parameter reads what the function already holds, if no local hides it
        const alias = (binding, value) => {
            if (binding.name === value)
                return;
            // a primitive is written where it's read
            if (primitive.test(value) &&
                !binding.writes.length &&
                binding.references.every(({ id }) => id.parent?.type !== "MemberExpression" || id.parent.object !== id)) {
                renamed.set(binding, value);
                return;
            }
            // e.g. what a factory flattened before declares
            const holder = holders.get(value) ?? (values.get(value) === value ? value : undefined);
            const isHidden = bindingsNamed
                .get(holder)
                ?.some(other => other !== binding &&
                d.fn.start <= other.id.start &&
                other.id.start < d.fn.end);
            if (holder && !isHidden) {
                if (holder !== binding.name)
                    renamed.set(binding, holder);
                return;
            }
            const name = isFree(binding.name) ? binding.name : fresh(binding.name);
            values.set(name, value);
            holders.set(value, name);
            aliases += `const ${name} = ${value}\n`;
            if (name !== binding.name)
                renamed.set(binding, name);
        };
        for (const [i, param] of d.fn.params.entries()) {
            const arg = d.call.arguments[i];
            if (param.type === "Identifier") {
                const value = arg.type === "Identifier" && membersOf.has(arg.name) ?
                    wholeOf(arg.name)
                    : code.slice(arg.start, arg.end);
                const binding = scopes.bindingsById.get(param);
                // a runtime value only passed on, e.g. a failure site, needs no constant
                if (runtimeMember.test(value) &&
                    binding.references.every(({ id }) => id.parent?.type === "CallExpression" &&
                        id.parent.arguments.includes(id)))
                    renamed.set(binding, value);
                else
                    alias(binding, value);
            }
            else if (param.type === "ObjectPattern") {
                const unit = arg.name;
                for (const p of param.properties) {
                    alias(scopes.bindingsById.get(p.value), membersOf.get(unit)?.[p.key.value] ?? `${unit}[${p.key.value}]`);
                }
            }
        }
        const returned = body.body[body.body.length - 1];
        const returnedLocal = d.returnsValue && returned.argument?.type === "Identifier" ?
            scopes.byId.get(returned.argument)?.binding
            : undefined;
        const destructured = new Map(d.names?.map((name, i) => [
            scopes.byId.get(returned.argument.elements[i])?.binding,
            name
        ]));
        for (const binding of bindingsIn.get(d.fn) ?? []) {
            if (binding.kind === "param")
                continue;
            const name = binding === returnedLocal ?
                d.name
                : (destructured.get(binding) ??
                    (isFree(binding.name) ? binding.name : fresh(binding.name)));
            values.set(name, name);
            if (name !== binding.name)
                renamed.set(binding, name);
        }
        for (const [binding, name] of renamed) {
            const ids = new Set([
                binding.id,
                ...binding.writes,
                ...binding.references.map(reference => reference.id)
            ]);
            for (const id of ids) {
                if (id.start <= body.start)
                    continue;
                // terser and swc would inline a function called once
                const isCalled = binding.kind === "param" &&
                    id.parent?.type === "CallExpression" &&
                    id.parent.callee === id;
                replace(id, isCalled ? `/* @__NOINLINE__ */ ${name}` : name);
            }
        }
        s.overwrite(d.node.start, body.start + 1, aliases);
        if (returnedLocal || d.names) {
            s.overwrite(returned.start, d.node.end, "");
            return;
        }
        if (d.returnsValue) {
            const value = returned.argument;
            s.overwrite(returned.start, value.start, `const ${d.name} = `);
            s.overwrite(value.end, d.node.end, "");
            return;
        }
        const elements = returned.argument.elements;
        membersOf.set(d.name, elements.map(e => {
            const binding = scopes.byId.get(e)?.binding;
            return (binding && renamed.get(binding)) ?? e.name;
        }));
        s.overwrite(returned.start, d.node.end, "");
    };
    for (const d of declarations) {
        if (d.kind === "value") {
            values.set(d.name, d.name);
            holders.set(d.name, d.name);
        }
        else if (d.kind === "templateCall") {
            const members = nameMembers(d.name, d.length);
            s.overwrite(d.id.start, d.id.end, `[${members.join(", ")}]`);
        }
        else if (d.kind === "array") {
            const elements = d.array.elements;
            const members = nameMembers(d.name, elements.length);
            s.overwrite(d.node.start, d.array.start + 1, `const ${members[0]} = `);
            for (let i = 1; i < elements.length; i++) {
                const comma = commaBetween(code, elements[i - 1].end, elements[i].start);
                s.overwrite(comma, comma + 1, `, ${members[i]} =`);
            }
            // a trailing comma, as where errors "none" leaves no Apply, would
            // continue the declaration
            const trailing = commaBetween(code, elements[elements.length - 1].end, d.array.end - 1);
            s.overwrite(trailing ?? d.array.end - 1, d.array.end, "");
        }
        else
            flattenFactory(d);
    }
    // a unit read whole in the function is its members
    const isFactoryArg = spansContaining(factories.flatMap(d => d.call.arguments));
    for (const { id, binding } of scopes.references) {
        if (binding?.scope === scopes.root &&
            membersOf.has(binding.name) &&
            !isFactoryArg(id))
            replace(id, wholeOf(binding.name));
    }
    const { body, unwrapped } = withMembersUnwrapped(s.toString(), Object.fromEntries(creations.flatMap(c => c.declared?.memberReads ? [[c.name, c.declared.memberReads.name]] : [])));
    const exported = new Set();
    for (const [name, specifier] of specifiersByName)
        exported.add(`${specifier}\0${name}`);
    const cellImports = [
        ...new Set(units.flatMap(({ module }) => importsOf(module).filter(source => source.startsWith(cellPrefix))))
    ]
        .map(source => `import { ${source.slice(cellPrefix.length)} } from ${JSON.stringify(source)}\n`)
        .join("");
    // as measured for size, then written
    const writtenByReturned = new Map();
    const flat = {
        exported,
        unwrapped,
        code: body,
        write: read => {
            const values = read.map(name => membersOf.has(name) ? wholeOf(name) : name);
            // one value is returned as itself
            const returned = values.length === 1 ? values[0] : `[${values.join(", ")}]`;
            const key = `${returned}\0${read.join(",")}`;
            let written = writtenByReturned.get(key);
            if (written === undefined) {
                written = writtenUnitsOf(body, returned, read, created);
                writtenByReturned.set(key, written);
            }
            const names = written.read ?? read;
            // swc would inline the IIFE, making its constants module variables
            // V8 doesn't inline calls through
            return `const ${names.length === 1 ? names[0] : `[${names.join(", ")}]`} = /* @__NOINLINE__ */ (() => {
${written.body}
return ${written.returned}
})()`;
        },
        writeModule: read => `import * as runtime from "arktype/runtime"
${cellImports}
${flat.write(read)}

export { ${read.join(", ")} }
`
    };
    return flat;
};
// a validator created as an object of the one member each read reads is that member
const withMembersUnwrapped = (code, readMembers) => {
    const unwrapped = new Set();
    if (!Object.keys(readMembers).length)
        return { body: code, unwrapped };
    const { program } = parseUnits(code);
    const s = new MagicString(code);
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        for (const { id, init } of statement.declarations) {
            const [property] = init?.type === "ObjectExpression" && init.properties.length === 1 ?
                init.properties
                : [];
            if (id.type !== "Identifier" ||
                !(id.name in readMembers) ||
                property?.type !== "Property" ||
                property.kind !== "init" ||
                property.method ||
                property.computed ||
                property.key.type !== "Identifier" ||
                property.key.name !== readMembers[id.name])
                continue;
            s.overwrite(init.start, init.end, code.slice(property.value.start, property.value.end));
            unwrapped.add(id.name);
        }
    }
    return { body: s.toString(), unwrapped };
};
const parseUnits = (code) => parseCode("units.js", code, { sourceType: "module", preserveParens: false });
// a pass reuses the parse before it where that one changed nothing
const unitsParser = () => {
    let last;
    return code => {
        if (last?.code !== code) {
            const { program } = parseUnits(code);
            last = { code, program, scopes: new ModuleScopes(program) };
        }
        return last;
    };
};
const pureReturnedOf = ({ body, returned }, parse, read, created) => {
    if (!read || read.length <= 1)
        return;
    const code = `${body}\n;${returned}`;
    const { program, scopes } = parse(code);
    const last = program.body[program.body.length - 1];
    const array = (last?.type === "ExpressionStatement" &&
        last.expression.type === "ArrayExpression") ?
        last.expression
        : undefined;
    if (!array || array.elements.length !== read.length)
        return;
    const isPureRef = (node) => {
        node = unwrapExpression(node);
        if (node.type === "Identifier") {
            if (created?.has(node.name))
                return true;
            const binding = scopes.byId.get(node)?.binding;
            if (!binding || binding.scope !== scopes.root)
                return true;
            if (binding.declaration.type === "VariableDeclarator") {
                const init = binding.declaration.init;
                return !init || isPureExpression(init, code);
            }
            return binding.declaration.type === "FunctionDeclaration";
        }
        if (node.type === "ArrayExpression") {
            return node.elements.every(e => !e || (e.type !== "SpreadElement" && isPureRef(e)));
        }
        return isPureExpression(node, code);
    };
    return array.elements.map(el => !!el && el.type !== "SpreadElement" && isPureRef(el));
};
const writtenUnitsOf = (body, returned, read, created) => {
    const parse = unitsParser();
    let written = { body, returned };
    for (const pass of [
        skipAliases,
        inlineCalls,
        mergeEqualFunctions,
        dropUnread,
        readPartsDirectly
    ])
        written = untilUnchanged(written, parse, pass);
    const writesArrows = minifiedLengthOf(written.body) < minLazyText;
    written = untilUnchanged(written, parse, writesArrows ? functionsAsArrows : shareObjectChecks);
    written = untilUnchanged(written, parse, shareMessagedApplies(writesArrows));
    written = untilUnchanged(written, parse, shareFailuresAs(writesArrows));
    written = untilUnchanged(written, parse, mergeEqualFunctions);
    written = untilUnchanged(written, parse, dropUnread);
    const pureReturned = pureReturnedOf(written, parse, read, created);
    written = untilUnchanged(written, parse, writtenWhereRead);
    written = inGzipOrder(written, read, pureReturned);
    written.body = functionsDeclared(written.body);
    return written;
};
const untilUnchanged = ({ body, returned }, parse, pass) => {
    for (;;) {
        const code = `${body}\n;${returned}`;
        const s = new MagicString(code);
        const isSettled = pass(parse(code), s, body);
        if (!s.hasChanged())
            return { body, returned };
        returned = s.slice(body.length + 2, code.length);
        body = s.slice(0, body.length);
        if (isSettled)
            return { body, returned };
    }
};
// a constant declared as another, or a function only forwarding its parameters, is read as that one
const skipAliases = ({ program, scopes }, s) => {
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        for (const { id, init } of statement.declarations) {
            const binding = scopes.bindingsById.get(id);
            const isAlias = init?.type === "Identifier" && statement.kind === "const";
            const target = isAlias ? scopes.byId.get(init)?.binding
                : init ? forwardedOf(init, scopes)
                    : undefined;
            if (!binding ||
                target?.scope !== scopes.root ||
                target.kind !== "const" ||
                target === binding ||
                (!isAlias &&
                    !binding.references.every(({ id }) => id.parent?.type === "CallExpression" && id.parent.callee === id)))
                continue;
            renameReferences(s, binding, target.name);
        }
    }
};
const renameReferences = (s, binding, name) => {
    for (const { id } of binding.references) {
        const parent = id.parent;
        s.overwrite(id.start, id.end, parent?.type === "Property" && parent.shorthand ?
            `${binding.name}: ${name}`
            : name);
    }
};
const isFunctionExpression = (node) => node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";
const forwardedOf = (fn, scopes) => {
    if (!isFunctionExpression(fn) || fn.async)
        return;
    const [only] = fn.body.type === "BlockStatement" ? fn.body.body : [];
    const call = fn.body.type !== "BlockStatement" ? fn.body
        : fn.body.body.length === 1 && only.type === "ReturnStatement" ?
            only.argument
            : undefined;
    if (call?.type !== "CallExpression" ||
        call.callee.type !== "Identifier" ||
        !passesParams(call, fn))
        return;
    return scopes.byId.get(call.callee)?.binding;
};
// a function read once, as a call passing its own parameters, is its body where it's called
const inlineCalls = ({ code, program, scopes }, s, body) => {
    const declared = new Map();
    for (const { name } of scopes.bindingsById.values())
        declared.set(name, (declared.get(name) ?? 0) + 1);
    // by position, so those within a function are found by search
    let sorted;
    const referencesIn = (fn) => {
        sorted ??= [...scopes.references].sort((l, r) => l.id.start - r.id.start);
        let low = 0;
        let high = sorted.length;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (sorted[mid].id.start < fn.start)
                low = mid + 1;
            else
                high = mid;
        }
        const result = [];
        for (let i = low; i < sorted.length && sorted[i].id.start < fn.end; i++)
            result.push(sorted[i]);
        return result;
    };
    const readsAlike = (fn) => referencesIn(fn).every(({ id, binding }) => id.end > fn.end ||
        (binding?.declaration === fn ? !binding.writes.length
            : binding && binding.id.start > fn.start && binding.id.end < fn.end ?
                binding.kind !== "var"
                : (declared.get(id.name) ?? 0) <= 1));
    // each inline reads the code as parsed, so no other may touch its span
    const edited = [];
    const isEdited = (start, end) => edited.some(span => start < span[1] && span[0] < end);
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        const { declarations } = statement;
        for (const [i, { id, init: fn }] of declarations.entries()) {
            const references = scopes.bindingsById.get(id)?.references ?? [];
            const call = references[0]?.id.parent;
            if (!fn ||
                !isFunctionExpression(fn) ||
                fn.async ||
                references.length !== 1 ||
                call?.type !== "CallExpression" ||
                call.callee !== references[0].id ||
                (call.start > fn.start && call.end < fn.end) ||
                !passesParams(call, fn, scopes) ||
                !readsAlike(fn))
                continue;
            const onlyReturn = (fn.body.type === "BlockStatement" &&
                fn.body.body.length === 1 &&
                fn.body.body[0].type === "ReturnStatement" &&
                fn.body.body[0].argument) ?
                fn.body.body[0].argument
                : undefined;
            const [replaced, text] = fn.body.type !== "BlockStatement" ?
                call.parent?.type !== "ExpressionStatement" ?
                    [call, `(${code.slice(fn.body.start, fn.body.end)})`]
                    : []
                : onlyReturn && call.parent?.type !== "ExpressionStatement" ?
                    [call, `(${code.slice(onlyReturn.start, onlyReturn.end)})`]
                    : (call.parent?.type === "ReturnStatement" &&
                        fn.body.body[fn.body.body.length - 1]?.type === "ReturnStatement") ?
                        [call.parent, code.slice(fn.body.start, fn.body.end)]
                        : [];
            if (!replaced)
                continue;
            const [start, end] = declarations.length === 1 ?
                [statement.start, statementEndIn(body, statement)]
                : i < declarations.length - 1 ?
                    [declarations[i].start, declarations[i + 1].start]
                    : [declarations[i - 1].end, declarations[i].end];
            if (isEdited(replaced.start, replaced.end) || isEdited(start, end))
                continue;
            edited.push([replaced.start, replaced.end], [start, end]);
            s.overwrite(replaced.start, replaced.end, text);
            s.remove(start, end);
            break;
        }
    }
};
// a constant read once, where the units run once, is written where it's read: a
// minified name is the one text gzip can't shrink, and a validator's read only
// to be returned says nothing. A value moves only where it then runs as surely,
// and in the same order with each impure call; a function read once moves with
// the value it's passed in, as a traversal into its validator's creation
const writtenWhereRead = ({ code, program, scopes }, s, body) => {
    const functions = [];
    const values = [];
    // where each impure statement or initializer runs
    const impure = new Map();
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration") {
            if (statement.type !== "EmptyStatement" &&
                (statement.type !== "ExpressionStatement" ||
                    !isPureExpression(statement.expression, code)))
                impure.set(statement, statement.start);
            continue;
        }
        for (const declarator of statement.declarations) {
            const { id, init } = declarator;
            if (init && !isPureExpression(init, code))
                impure.set(declarator, declarator.start);
            const binding = scopes.bindingsById.get(id);
            const [read] = binding?.references ?? [];
            if (statement.kind !== "const" ||
                !init ||
                binding?.references.length !== 1 ||
                read.isWrite ||
                read.id.start < declarator.end)
                continue;
            if (isFunctionExpression(unwrapExpression(init))) {
                if (isRunOnce(read.id))
                    functions.push([declarator, read]);
            }
            else if (isRunSurely(read.id))
                values.push([declarator, read]);
        }
    }
    const moving = new Map();
    const hasImpureBetween = (declarator, readStart) => {
        for (const [other, at] of impure) {
            if (other !== declarator && declarator.end < at && at < readStart)
                return true;
        }
        return false;
    };
    // the last first, so one moving past another sees where it went
    for (const [declarator, read] of values.reverse()) {
        const passes = (impure.size > 0 && hasImpureBetween(declarator, read.id.start)) ||
            callsBefore(topStatementOf(read.id), read.id, code);
        if (passes)
            continue;
        moving.set(read, declarator);
        if (impure.has(declarator))
            impure.set(declarator, read.id.start);
    }
    if (!moving.size)
        return true;
    const isInMoved = spansContaining([...moving.values()].map(d => d.init));
    for (const [declarator, read] of functions)
        if (isInMoved(read.id))
            moving.set(read, declarator);
    const reads = [...moving.keys()].sort((l, r) => l.id.start - r.id.start);
    const lowerBoundRead = (pos) => {
        let lo = 0;
        let hi = reads.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (reads[mid].id.start < pos)
                lo = mid + 1;
            else
                hi = mid;
        }
        return lo;
    };
    // a span's text with each read within it written as what it reads
    const textOf = (start, end) => {
        let text = "";
        for (let i = lowerBoundRead(start); i < reads.length; i++) {
            const read = reads[i];
            if (read.id.start >= end)
                break;
            if (read.id.start < start || read.id.end > end)
                continue;
            text += code.slice(start, read.id.start) + writtenAt(read);
            start = read.id.end;
        }
        return text + code.slice(start, end);
    };
    const writtenAt = (read) => {
        const { init } = moving.get(read);
        const text = textOf(init.start, init.end);
        const parent = read.id.parent;
        return (parent?.type === "Property" && parent.shorthand ?
            `${read.id.name}: ${text}`
            : ((parent?.type === "CallExpression" ||
                parent?.type === "NewExpression") &&
                parent.callee === read.id) ?
                `(${text})`
                : text);
    };
    const moved = new Set(moving.values());
    const isMoved = spansContaining([...moved].map(d => d.init));
    for (const read of reads) {
        if (!isMoved(read.id))
            s.overwrite(read.id.start, read.id.end, writtenAt(read));
    }
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        const { declarations } = statement;
        let last = declarations.length - 1;
        while (last >= 0 && moved.has(declarations[last]))
            last--;
        if (last === -1) {
            s.remove(statement.start, statementEndIn(body, statement));
            continue;
        }
        for (let i = 0; i < last; i++) {
            if (moved.has(declarations[i]))
                s.remove(declarations[i].start, declarations[i + 1].start);
        }
        if (last < declarations.length - 1) {
            s.remove(declarations[last].end, statementEndIn(body, declarations[declarations.length - 1]));
        }
    }
    return true;
};
// a function's read the units' own body runs, once, as no function, class or loop holds it
const isRunOnce = (id) => {
    for (let node = id.parent; node; node = node.parent) {
        switch (node.type) {
            case "ArrowFunctionExpression":
            case "FunctionExpression":
            case "FunctionDeclaration":
            case "ClassBody":
            case "ForStatement":
            case "ForInStatement":
            case "ForOfStatement":
            case "WhileStatement":
            case "DoWhileStatement":
                return false;
        }
    }
    return true;
};
// a value's read run once, and whenever its statement is, as an element, an argument or a property's value
const isRunSurely = (id) => {
    let child = id;
    for (let node = id.parent; node; child = node, node = node.parent) {
        switch (node.type) {
            case "ArrayExpression":
            case "ObjectExpression":
            case "ParenthesizedExpression":
            case "ExpressionStatement":
            case "VariableDeclaration":
            case "Program":
                continue;
            case "Property":
                if (node.value !== child || node.computed)
                    return false;
                continue;
            case "CallExpression":
            case "NewExpression":
                if (node.callee === child)
                    return false;
                continue;
            case "VariableDeclarator":
                if (node.init !== child)
                    return false;
                continue;
            default:
                return false;
        }
    }
    return true;
};
const topStatementOf = (node) => {
    while (node.parent && node.parent.type !== "Program")
        node = node.parent;
    return node;
};
// whether a statement calls something impure before it reads a value there
const callsBefore = (statement, read, code) => {
    let calls = false;
    walk(statement, node => {
        if ((node.type === "CallExpression" || node.type === "NewExpression") &&
            node.end <= read.start &&
            !isPureExpression(node, code))
            calls = true;
        return !isFunctionExpression(node);
    });
    return calls;
};
// the last statement's span takes in the `;` and return the pass appends
const statementEndIn = (body, statement) => Math.min(statement.end, body.length);
const passesParams = (call, fn, scopes) => (scopes ?
    call.arguments.length <= fn.params.length
    : call.arguments.length === fn.params.length) &&
    fn.params.every((param, i) => param.type === "Identifier" &&
        (i < call.arguments.length ?
            call.arguments[i].type === "Identifier" &&
                call.arguments[i].name === param.name
            : !scopes.bindingsById.get(param)?.references.length));
// a function written as another is, reading what that reads, is that one, as
// content can differ below what a traversal reads: a Transform writing defaults
// doesn't read its unit's bounds. Its readers may then be written alike in turn.
// A function holding properties keeps them to itself
const mergeEqualFunctions = ({ code, program, scopes }, s) => {
    const firstByText = new Map();
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration" || statement.kind !== "const")
            continue;
        for (const { id, init } of statement.declarations) {
            const binding = scopes.bindingsById.get(id);
            if (!binding ||
                !init ||
                !isFunctionExpression(init) ||
                binding.references.some(({ id }) => id.parent?.type === "MemberExpression" && id.parent.object === id))
                continue;
            const text = textOfFunction(code, init, binding);
            const first = firstByText.get(text);
            if (!first)
                firstByText.set(text, binding);
            else
                renameReferences(s, binding, first.name);
        }
    }
};
// its text without what a build's passes annotate apart, and reading itself as itself
const textOfFunction = (code, fn, binding) => {
    let text = "";
    let at = fn.start;
    const own = binding.references
        .filter(({ id }) => fn.start <= id.start && id.end <= fn.end)
        .sort((l, r) => l.id.start - r.id.start);
    for (const { id } of own) {
        text += `${code.slice(at, id.start)}\0`;
        at = id.end;
    }
    return (text + code.slice(at, fn.end)).replace(noInlineAnnotation, "");
};
const noInlineAnnotation = /\/\* @__NOINLINE__ \*\/ /g;
// an array's element read where it's written is that element, and a value read
// from a function called where it's declared is that value, since what its
// annotation told a bundler has been decided
const readPartsDirectly = ({ code, program }, s) => {
    walk(program, node => {
        if (node.type !== "MemberExpression" ||
            !node.computed ||
            node.object.type !== "ArrayExpression" ||
            node.property.type !== "Literal" ||
            typeof node.property.value !== "number" ||
            !node.object.elements.every(element => element?.type === "Identifier"))
            return true;
        const element = node.object.elements[node.property.value];
        s.overwrite(node.start, node.end, element.name);
        return false;
    });
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        for (const { init } of statement.declarations) {
            if (init?.type !== "CallExpression" ||
                init.arguments.length ||
                init.callee.type !== "ArrowFunctionExpression" ||
                init.callee.params.length ||
                init.callee.body.type === "BlockStatement")
                continue;
            const { body } = init.callee;
            s.overwrite(init.start, init.end, code.slice(body.start, body.end));
        }
    }
};
// V8 parses a function declared for a sixth less than a constant holding it, and
// a call reads it without checking it's been initialized
const functionsDeclared = (body) => {
    const { program } = parseUnits(body);
    const s = new MagicString(body);
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration" || statement.kind !== "const")
            continue;
        const { declarations } = statement;
        if (!declarations.some(declaresFunction))
            continue;
        s.overwrite(statement.start, statement.end, declarations
            .map(declarator => declaresFunction(declarator) ?
            `function ${declarator.id.name}${body.slice(declarator.init.start + "function".length, declarator.init.end)}`
            : `const ${body.slice(declarator.start, declarator.end)}`)
            .join("\n"));
    }
    return s.toString();
};
const declaresFunction = ({ id, init }) => id.type === "Identifier" && !!init && isPlainFunction(init);
// a function expression that neither names itself nor is async or a generator
const isPlainFunction = (node) => node.type === "FunctionExpression" &&
    !node.id &&
    !!node.body &&
    !node.async &&
    !node.generator;
const isConstantFailureArg = (arg) => arg.type === "Literal" ||
    (arg.type === "Identifier" && arg.name === "undefined") ||
    (arg.type === "UnaryExpression" &&
        ((arg.operator === "void" && arg.argument.type === "Literal") ||
            (arg.operator === "-" &&
                arg.argument.type === "Literal" &&
                typeof arg.argument.value === "number"))) ||
    (arg.type === "MemberExpression" &&
        !arg.computed &&
        arg.object.type === "Identifier" &&
        arg.object.name === "runtime" &&
        arg.property.type === "Identifier");
const isSafeUnmessagedRef = (ref, bodyLength) => {
    const id = ref.id;
    const parent = id.parent;
    if (!parent)
        return false;
    if (parent.type === "ArrayExpression" && id.start > bodyLength)
        return true;
    if (parent.type !== "CallExpression")
        return false;
    if (parent.arguments.some(arg => arg.type === "SpreadElement"))
        return false;
    if (parent.callee === id)
        return parent.arguments.length === 2;
    if (parent.callee.type === "MemberExpression" &&
        !parent.callee.computed &&
        parent.callee.property.type === "Identifier") {
        const prop = parent.callee.property.name;
        if (prop === "_k" && parent.arguments[0] === id)
            return parent.arguments.length <= 4;
        if (parent.callee.object.type === "Identifier" &&
            parent.callee.object.name === "runtime") {
            if (prop === "optKey" && parent.arguments[1] === id)
                return parent.arguments.length === 4;
            if (prop === "optKeyBy" && parent.arguments[2] === id)
                return parent.arguments.length === 5;
            if (prop === "reqKeyBy" && parent.arguments[2] === id)
                return parent.arguments.length === 6;
        }
    }
    return false;
};
// deduplicates leaf Apply functions that differ only by a single custom message
// string literal, passing that message as a third parameter through _k / optKey
// / optKeyBy / reqKeyBy, and hoists repeated message literals in singletons
const shareMessagedApplies = (writesArrows) => ({ code, program, scopes }, s, body) => {
    const messagedByKey = new Map();
    const unmessagedByKey = new Map();
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration" ||
            statement.kind !== "const")
            continue;
        for (const { id, init } of statement.declarations) {
            if (id.type !== "Identifier" ||
                !applyName.test(id.name) ||
                !init ||
                !isFunctionExpression(init) ||
                init.async ||
                init.params.length !== 2 ||
                init.params[0].type !== "Identifier" ||
                init.params[1].type !== "Identifier" ||
                init.body.type !== "BlockStatement")
                continue;
            const binding = scopes.bindingsById.get(id);
            if (!binding || !binding.references.length)
                continue;
            const p0 = init.params[0].name;
            const p1 = init.params[1].name;
            const fourArgs = [];
            const threeArgs = [];
            let disqualified = false;
            walk(init.body, node => {
                if (disqualified)
                    return false;
                if (node !== init &&
                    (isFunctionExpression(node) || node.type === "FunctionDeclaration"))
                    return false;
                if (node.type !== "CallExpression")
                    return true;
                if (node.callee.type === "MemberExpression" &&
                    !node.callee.computed &&
                    node.callee.property.type === "Identifier") {
                    const prop = node.callee.property.name;
                    if (prop === "_k" ||
                        prop === "optKey" ||
                        prop === "optKeyBy" ||
                        prop === "reqKeyBy" ||
                        prop === "failsSite" ||
                        prop === "failsKeySite") {
                        disqualified = true;
                        return false;
                    }
                    if (prop === "_e" &&
                        node.callee.object.type === "Identifier" &&
                        node.callee.object.name === p1) {
                        if (node.arguments.some(arg => arg.type === "SpreadElement")) {
                            disqualified = true;
                            return false;
                        }
                        if (node.arguments.length === 4) {
                            const arg3 = node.arguments[3];
                            if (arg3.type === "Literal" && typeof arg3.value === "string")
                                fourArgs.push(node);
                            else {
                                disqualified = true;
                                return false;
                            }
                        }
                        else if (node.arguments.length === 3)
                            threeArgs.push(node);
                        else {
                            disqualified = true;
                            return false;
                        }
                    }
                }
                return true;
            });
            if (disqualified)
                continue;
            const fnTextNoStrings = code
                .slice(init.start, init.end)
                .replace(/"(?:[^"\\]|\\.)*"/g, '""');
            const bodyText = code.slice(init.body.start, init.body.end);
            const base = init.body.start;
            const pickParam = () => {
                let candidate = "m";
                let n = 0;
                while (new RegExp(`\\b${candidate}\\b`).test(fnTextNoStrings))
                    candidate = `_m${n++}`;
                return candidate;
            };
            if (fourArgs.length > 0) {
                const msg = fourArgs[0].arguments[3].value;
                if (msg.length < 4 ||
                    !fourArgs.every(call => call.arguments[3].value === msg))
                    continue;
                const msgParam = pickParam();
                let templateBody = "";
                let cursor = 0;
                for (const call of fourArgs) {
                    const arg3 = call.arguments[3];
                    templateBody += bodyText.slice(cursor, arg3.start - base) + msgParam;
                    cursor = arg3.end - base;
                }
                templateBody += bodyText.slice(cursor);
                const key = `(${p0}, ${p1}, ${msgParam}) ${templateBody}`;
                pushTo(messagedByKey, key, {
                    id,
                    binding,
                    init,
                    p0,
                    p1,
                    msgParam,
                    msg,
                    msgRaw: JSON.stringify(msg),
                    calls: fourArgs,
                    templateBody
                });
            }
            else if (threeArgs.length > 0) {
                if (!binding.references.every(ref => isSafeUnmessagedRef(ref, body.length)))
                    continue;
                const msgParam = pickParam();
                let templateBody = "";
                let cursor = 0;
                for (const call of threeArgs) {
                    const arg2 = call.arguments[2];
                    templateBody +=
                        bodyText.slice(cursor, arg2.end - base) + `, ${msgParam}`;
                    cursor = arg2.end - base;
                }
                templateBody += bodyText.slice(cursor);
                const key = `(${p0}, ${p1}, ${msgParam}) ${templateBody}`;
                if (!unmessagedByKey.has(key)) {
                    unmessagedByKey.set(key, {
                        id,
                        binding,
                        init,
                        p0,
                        p1,
                        msgParam,
                        msg: undefined,
                        msgRaw: undefined,
                        calls: threeArgs,
                        templateBody
                    });
                }
            }
        }
    }
    const declarations = [];
    for (const [key, entries] of messagedByKey) {
        const unmessaged = unmessagedByKey.get(key);
        if (entries.length >= 2 || (entries.length === 1 && unmessaged)) {
            const sample = entries[0];
            let sharedName;
            if (unmessaged) {
                sharedName = unmessaged.id.name;
                s.appendRight(unmessaged.init.params[1].end, `, ${unmessaged.msgParam}`);
                for (const call of unmessaged.calls)
                    s.appendRight(call.arguments[2].end, `, ${unmessaged.msgParam}`);
            }
            else {
                sharedName = nameFreeIn(code, `applyM${declarations.length}`);
                declarations.push(writesArrows ?
                    `const ${sharedName} = (${sample.p0}, ${sample.p1}, ${sample.msgParam}) => ${sample.templateBody}\n`
                    : `const ${sharedName} = function (${sample.p0}, ${sample.p1}, ${sample.msgParam}) ${sample.templateBody}\n`);
            }
            for (const entry of entries) {
                let needsWrapper = false;
                for (const ref of entry.binding.references) {
                    const id = ref.id;
                    const parent = id.parent;
                    if (parent?.type === "CallExpression" &&
                        parent.callee.type === "MemberExpression" &&
                        !parent.callee.computed &&
                        parent.callee.property.type === "Identifier" &&
                        !parent.arguments.some(arg => arg.type === "SpreadElement")) {
                        const prop = parent.callee.property.name;
                        const onRuntime = parent.callee.object.type === "Identifier" &&
                            parent.callee.object.name === "runtime";
                        if (prop === "_k" &&
                            parent.arguments[0] === id &&
                            parent.arguments.length === 5 &&
                            parent.arguments[4].type === "Literal" &&
                            parent.arguments[4].value === entry.msg) {
                            const ctxName = code.slice(parent.callee.object.start, parent.callee.object.end);
                            const expectedText = code.slice(parent.arguments[3].start, parent.arguments[3].end);
                            s.overwrite(parent.callee.start, parent.callee.end, "runtime.reqKeyM");
                            s.overwrite(id.start, id.end, `${ctxName}, ${sharedName}`);
                            s.overwrite(parent.arguments[3].start, parent.arguments[4].end, `${entry.msgRaw}, ${expectedText}`);
                            continue;
                        }
                        if (onRuntime &&
                            prop === "optKey" &&
                            parent.arguments[1] === id &&
                            parent.arguments.length === 4) {
                            s.overwrite(parent.callee.property.start, parent.callee.property.end, "optKeyM");
                            s.overwrite(id.start, id.end, sharedName);
                            s.appendRight(parent.arguments[3].end, `, ${entry.msgRaw}`);
                            continue;
                        }
                        if (onRuntime &&
                            prop === "optKeyBy" &&
                            parent.arguments[2] === id &&
                            parent.arguments.length === 5) {
                            s.overwrite(parent.callee.property.start, parent.callee.property.end, "optKeyByM");
                            s.overwrite(id.start, id.end, sharedName);
                            s.appendRight(parent.arguments[4].end, `, ${entry.msgRaw}`);
                            continue;
                        }
                        if (onRuntime &&
                            prop === "reqKeyByM" &&
                            parent.arguments[2] === id &&
                            parent.arguments.length === 7 &&
                            parent.arguments[5].type === "Literal" &&
                            parent.arguments[5].value === entry.msg) {
                            s.overwrite(id.start, id.end, sharedName);
                            continue;
                        }
                    }
                    needsWrapper = true;
                }
                if (needsWrapper) {
                    s.overwrite(entry.init.start, entry.init.end, writesArrows ?
                        `(${entry.p0}, ${entry.p1}) => ${sharedName}(${entry.p0}, ${entry.p1}, ${entry.msgRaw})`
                        : `function (${entry.p0}, ${entry.p1}) { return ${sharedName}(${entry.p0}, ${entry.p1}, ${entry.msgRaw}) }`);
                }
            }
        }
        else {
            const entry = entries[0];
            if (entry.calls.length >= 2 &&
                (entry.calls.length - 1) * entry.msgRaw.length > 14) {
                s.appendRight(entry.init.body.start + 1, ` const ${entry.msgParam} = ${entry.msgRaw};`);
                for (const call of entry.calls) {
                    s.overwrite(call.arguments[3].start, call.arguments[3].end, entry.msgParam);
                }
            }
        }
    }
    if (declarations.length)
        s.prependRight(0, declarations.join(""));
    return true;
};
// what fails is written as literals where it fails, as gzip writes its text's
// repeats in fewer bytes than a name. Literals whose repeats are bytes enough
// are written once, in a function each failure calls, so the text a load parses
// shrinks. Nothing runs as the program loads, and only a failing call pays for
// the frame
const shareFailuresAs = (writesArrows) => ({ code, program, scopes }, s) => {
    // by the call each would share, then its parameters
    const callsByShared = new Map();
    const paramsByShared = new Map();
    walk(program, node => {
        if (node.type !== "CallExpression" ||
            node.callee.type !== "MemberExpression" ||
            node.callee.object.type !== "Identifier" ||
            node.callee.property.type !== "Identifier")
            return true;
        const fails = node.callee.property.name;
        const onRuntime = node.callee.object.name === "runtime";
        const args = node.arguments;
        if (onRuntime && (fails === "failsSite" || fails === "failsKeySite")) {
            const expectedLen = fails === "failsSite" ? 3 : 4;
            if (args.length === expectedLen &&
                !args.some(arg => arg.type === "SpreadElement")) {
                const siteArg = args[1];
                const isConstSite = (siteArg.type === "Identifier" &&
                    scopes.byId.get(siteArg)?.binding?.scope === scopes.root &&
                    scopes.byId.get(siteArg)?.binding?.kind === "const") ||
                    isClosedConstant(siteArg);
                if (isConstSite) {
                    const siteText = code.slice(siteArg.start, siteArg.end);
                    const params = fails === "failsSite" ? "ctx, data" : "ctx, data, key";
                    const shared = fails === "failsSite" ?
                        `runtime.failsSite(ctx, ${siteText}, data)`
                        : `runtime.failsKeySite(ctx, ${siteText}, data, key)`;
                    paramsByShared.set(shared, params);
                    const isIdent = siteArg.type === "Identifier";
                    const literals = { start: args[0].end, end: siteArg.end };
                    pushTo(callsByShared, shared, {
                        callee: node.callee,
                        on: undefined,
                        first: args[0],
                        literals,
                        minSaved: isIdent ? 64 : minSavedByShared,
                        savedPerCall: isIdent ? 3 : literals.end - literals.start
                    });
                }
            }
            return true;
        }
        const passed = (onRuntime ? passedToFailing : passedToErrors).get(fails);
        if (!passed ||
            args.length <= passed.length ||
            args.some((arg, i) => arg.type === "SpreadElement" ||
                (i >= passed.length && !isConstantFailureArg(arg))))
            return true;
        const literals = {
            start: args[passed.length - 1].end,
            end: args[args.length - 1].end
        };
        const shared = `${onRuntime ? "runtime" : "ctx"}.${fails}(${passed.join(", ")}${code.slice(literals.start, literals.end)})`;
        paramsByShared.set(shared, (onRuntime ? passed : ["ctx", ...passed]).join(", "));
        pushTo(callsByShared, shared, {
            callee: node.callee,
            on: onRuntime ? undefined : node.callee.object.name,
            first: args[0],
            literals,
            minSaved: minSavedByShared,
            savedPerCall: literals.end - literals.start
        });
        // an Apply a key is entered by may be written where it's passed
        return true;
    });
    const declarations = [];
    for (const [shared, calls] of callsByShared) {
        const { minSaved, savedPerCall } = calls[0];
        if ((calls.length - 1) * savedPerCall < minSaved)
            continue;
        const name = nameFreeIn(code, `fails${declarations.length}`);
        const params = paramsByShared.get(shared);
        declarations.push(writesArrows ?
            `const ${name} = (${params}) => ${shared}\n`
            : `const ${name} = function (${params}) { return ${shared} }\n`);
        for (const { callee, on, first, literals } of calls) {
            s.overwrite(callee.start, callee.end, name);
            if (on)
                s.appendLeft(first.start, `${on}, `);
            s.remove(literals.start, literals.end);
        }
    }
    if (declarations.length)
        s.prependRight(0, declarations.join(""));
    return true;
};
// what a call failing as literals passes of its own before them: the errors'
// methods, and the runtime's functions taking the errors first
const passedToErrors = new Map([
    ["_e", ["data"]],
    ["_k", ["apply", "data", "key"]]
]);
const passedToFailing = new Map([
    ["failsKey", ["ctx", "data", "key"]],
    ["failsVal", ["ctx", "data", "key"]],
    ["failsWith", ["ctx", "data"]],
    ["failsKeyWith", ["ctx", "data", "key"]],
    ["failsIn", ["ctx", "apply", "data", "key"]],
    ["reqKeyBy", ["ctx", "allows", "apply", "data", "key"]],
    ["reqKeyM", ["ctx", "apply", "data", "key", "message"]],
    ["reqKeyByM", ["ctx", "allows", "apply", "data", "key", "message"]],
    ["applyPred", ["ctx", "predicate", "data"]],
    ["enumKey", ["ctx", "data", "key"]]
]);
// the bytes of literals a function must save to be written. esbuild default,
// min / gz (B), sharing none, what saves 384, 768 and 1536: 92 Types 77147 /
// 11838, 73377 / 11855, 74586 / 11838, 75352 / 11820; 1012 617274 / 42964,
// 543642 / 42366, 548454 / 42381, 561099 / 42400. shop's 28 keys missing "a
// string" save 297, and shared cost it 5 B of gz (min -282)
const minSavedByShared = 384;
// an Apply opens by checking data is an object, in a program of objects the text
// it most repeats. Hot on a rejected call, V8 inlines each call as it read the text
const shareObjectChecks = ({ code, program }, s) => {
    // each with what it returns where it fails, if it's a statement returning
    const checks = [];
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        for (const { id, init } of statement.declarations) {
            if (!init ||
                !isFunctionExpression(init) ||
                !applyName.test(id.name ?? ""))
                continue;
            for (const check of code
                .slice(init.start, init.end)
                .matchAll(objectCheck))
                checks.push([init.start + check.index, check[0], check[1]]);
        }
    }
    const isObject = nameFreeIn(code, "isObjectData");
    const notObject = nameFreeIn(code, "notObjectData");
    const fails = checks.find(check => check[2])?.[2];
    const helpers = `const ${isObject} = function (data) { return data instanceof Object || Object(data) === data }\n${fails ?
        `const ${notObject} = function (data, ctx) { return ${fails} }\n`
        : ""}`;
    const calls = checks.map(([, , fails]) => fails ?
        `if (!${isObject}(data)) return ${notObject}(data, ctx)`
        : `${isObject}(data)`);
    if (minifiedLengthOf(helpers + calls.join("")) >=
        minifiedLengthOf(checks.map(([, text]) => text).join("")))
        return true;
    for (const [i, [start, text]] of checks.entries())
        s.overwrite(start, start + text.length, calls[i]);
    s.prependRight(0, helpers);
    return true;
};
// arrows are shorter than function expressions and gzip smaller, and V8 reads
// them in full where a function holds them. That costs about 47 instructions a
// byte of this text (6394 bytes cost 0.3M, 33745 cost 1.6M), so under half a
// million the bytes are worth more
const minLazyText = 12_000;
const functionsAsArrows = ({ code, program }, s) => {
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        for (const { init } of statement.declarations) {
            if (!init || !isPlainFunction(init))
                continue;
            let readsOwn = false;
            walk(init, node => {
                if (node.type === "ThisExpression" ||
                    (node.type === "Identifier" && node.name === "arguments"))
                    readsOwn = true;
                return !readsOwn;
            });
            if (readsOwn)
                continue;
            s.overwrite(init.start, init.body.start, `${code.slice(init.start + "function".length, init.body.start).trim()} => `);
        }
    }
    return true;
};
const applyName = /Apply(?:\$\d+)?$/;
const objectCheck = /if \(!\(\(data instanceof Object \|\| Object\(data\) === data\)\)\) {\s*return (!ctx\._e\(data, "domain", "an object"\));?\s*}|\(data instanceof Object \|\| Object\(data\) === data\)/g;
const nameFreeIn = (code, name) => code.includes(name) ? nameFreeIn(code, `${name}_`) : name;
// a bundler drops only a module's unread declarations, not a function's
const dropUnread = ({ code, program, scopes }, s, body) => {
    const dropped = [];
    // dropped once nothing reads them
    const droppable = [];
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration")
            continue;
        const { declarations } = statement;
        const unread = declarations.map(declarator => {
            const binding = scopes.bindingsById.get(declarator.id);
            if (!binding ||
                (declarator.init && !isPureExpression(declarator.init, code)))
                return false;
            if (binding.references.length) {
                droppable.push(binding);
                return false;
            }
            // a name declared again is bound by its next declaration
            if (binding.writes.length)
                droppable.push(binding);
            dropped.push(declarator);
            return true;
        });
        if (unread.every(Boolean))
            s.remove(statement.start, statementEndIn(body, statement));
        else if (unread.some(Boolean)) {
            const kept = declarations.filter((_, i) => !unread[i]);
            s.overwrite(statement.start, statementEndIn(body, statement), `${statement.kind} ${kept.map(d => code.slice(d.start, d.end)).join(", ")}`);
        }
    }
    // settled unless a declaration was read only by those dropped
    const isDropped = spansContaining(dropped);
    return !droppable.some(binding => binding.references.every(({ id }) => isDropped(id)));
};
const pureAnnotation = /^\s*[#@]__PURE__\s*$/;
const stripPureAnnotations = (source, annotations) => {
    let next = 0;
    return (start, end) => {
        while (next < annotations.length && annotations[next].start < start)
            next++;
        let text = "";
        for (; next < annotations.length && annotations[next].end <= end; next++) {
            text += source.slice(start, annotations[next].start);
            start = annotations[next].end;
        }
        return text + source.slice(start, end);
    };
};
const gzipSortKeyOf = (text) => text
    .replace(noInlineAnnotation, "")
    .replace(pureCommentRe, "")
    .replace(identTokenRe, token => (unitNameTest.test(token) ? "_" : token));
const isClosedConstant = (node) => {
    node = unwrapExpression(node);
    switch (node.type) {
        case "Literal":
            return true;
        case "Identifier":
            return node.name === "undefined";
        case "UnaryExpression":
            return ((node.operator === "void" ||
                node.operator === "-" ||
                node.operator === "+") &&
                isClosedConstant(node.argument));
        case "ArrayExpression":
            return node.elements.every(e => !e || (e.type !== "SpreadElement" && isClosedConstant(e)));
        case "ObjectExpression":
            return node.properties.every(p => p.type === "Property" &&
                (!p.computed || p.key.type === "Literal") &&
                isClosedConstant(p.value));
    }
    return false;
};
const restKindOf = (node) => {
    node = unwrapExpression(node);
    if (node.type === "Literal") {
        if ("regex" in node && node.regex)
            return "0";
        return typeof node.value === "string" ? "1" : "2";
    }
    if (node.type === "ArrayExpression")
        return "3";
    if (node.type === "ObjectExpression")
        return "4";
    return "5";
};
// functions first and beside those like them, so gzip finds their repeats,
// where there are enough to pay; co-sorts pure elements of written.returned
// with their destructured names, and strips pure annotations as a bundler keeps
// the calls anyway and oxc's minifier keeps their bytes
const inGzipOrder = (written, read, pureReturned) => {
    const { body, returned } = written;
    const { program, comments } = parseUnits(body);
    const annotations = comments.filter(comment => pureAnnotation.test(comment.value));
    const textOf = stripPureAnnotations(body, annotations);
    const functions = [];
    const closedRest = [];
    const rest = [];
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration") {
            rest.push(textOf(statement.start, statement.end));
            continue;
        }
        for (const declarator of statement.declarations) {
            const text = `${statement.kind} ${textOf(declarator.start, declarator.end)}`;
            const { init } = declarator;
            if (init && isFunctionExpression(init))
                functions.push([gzipSortKeyOf(body.slice(init.start, init.end)), text]);
            else if (statement.kind === "const" && init && isClosedConstant(init)) {
                closedRest.push([
                    `${restKindOf(init)}\0${gzipSortKeyOf(body.slice(init.start, init.end))}`,
                    text
                ]);
            }
            else
                rest.push(text);
        }
    }
    // parse returned expression to count functions inside single-use validators
    // inlined by writtenWhereRead and co-sort pure returned array elements
    const wrapped = `(${returned})`;
    const parsedReturned = parseUnits(wrapped);
    const returnedAnnotations = parsedReturned.comments.filter(comment => pureAnnotation.test(comment.value));
    const returnedTextOf = stripPureAnnotations(wrapped, returnedAnnotations);
    let returnedFunctions = 0;
    walk(parsedReturned.program, node => {
        if (isFunctionExpression(node))
            returnedFunctions++;
        return true;
    });
    const totalFunctions = functions.length + returnedFunctions;
    if (totalFunctions < minSortedFunctions) {
        return {
            body: stripPureAnnotations(body, annotations)(0, body.length),
            returned: stripPureAnnotations(wrapped, returnedAnnotations)(1, wrapped.length - 1),
            read
        };
    }
    const cmpKey = ([l], [r]) => l < r ? -1
        : l > r ? 1
            : 0;
    functions.sort(cmpKey);
    closedRest.sort(cmpKey);
    const sortedBody = [
        ...functions.map(([, text]) => text),
        ...closedRest.map(([, text]) => text),
        ...rest
    ].join("\n");
    // co-sort (read[i], element[i]) pairs across contiguous runs of pure elements
    const stmt = parsedReturned.program.body[0];
    const array = (stmt?.type === "ExpressionStatement" &&
        stmt.expression.type === "ArrayExpression") ?
        stmt.expression
        : undefined;
    if (!read || !array || array.elements.length !== read.length) {
        return {
            body: sortedBody,
            returned: stripPureAnnotations(wrapped, returnedAnnotations)(1, wrapped.length - 1),
            read
        };
    }
    const elements = array.elements;
    const pureFlags = pureReturned && pureReturned.length === elements.length ?
        pureReturned
        : elements.map(el => !!el && el.type !== "SpreadElement" && isPureExpression(el, wrapped));
    const elementTexts = elements.map(el => el ? returnedTextOf(el.start, el.end) : "");
    const sortedRead = [...read];
    const sortedElements = [...elementTexts];
    for (let i = 0; i < elements.length;) {
        if (!pureFlags[i]) {
            i++;
            continue;
        }
        let j = i;
        while (j < elements.length && pureFlags[j])
            j++;
        if (j - i > 1) {
            const slice = [];
            for (let k = i; k < j; k++)
                slice.push([gzipSortKeyOf(elementTexts[k]), k]);
            slice.sort((l, r) => l[0] < r[0] ? -1
                : l[0] > r[0] ? 1
                    : l[1] - r[1]);
            for (let k = 0; k < slice.length; k++) {
                const srcIdx = slice[k][1];
                sortedRead[i + k] = read[srcIdx];
                sortedElements[i + k] = elementTexts[srcIdx];
            }
        }
        i = j;
    }
    return {
        body: sortedBody,
        returned: `[${sortedElements.join(", ")}]`,
        read: sortedRead
    };
};
const minSortedFunctions = 32;
const pureCommentRe = /\/\* @__PURE__ \*\/ /g;
const runtimeMember = /^runtime\.\w+$/;
const primitive = /^(?:\d[\d+.e]*|"(?:[^\n"\\]|\\.)*"|true|false|null|undefined)$/;
const identTokenRe = /\b[\w$]+\b/g;
const unitNameTest = /(?:R\d+|Allows|Apply|Transform)(?:\$\d+)?$|^(?:fails\d+|(?:literal|site|regex|hole)[0-9a-z]+)(?:\$\d+)?$/;
const declarationOf = (statement, scopes, templates, created) => {
    const { id, init } = statement.declarations[0];
    const name = id.name;
    const node = statement;
    switch (init.type) {
        case "ArrayExpression":
            if (init.elements.length &&
                init.elements.every(e => e?.type === "ArrowFunctionExpression" ||
                    e?.type === "FunctionExpression"))
                return { kind: "array", name, node, array: init };
            break;
        case "ArrowFunctionExpression":
        case "FunctionExpression": {
            const length = returnedLengthOf(init);
            if (length)
                templates.set(name, length);
            break;
        }
        case "CallExpression": {
            const callee = init.callee;
            if (callee.type === "Identifier") {
                const length = templates.get(callee.name);
                if (length)
                    return { kind: "templateCall", name, node, id, length };
            }
            else if (callee.type === "ArrowFunctionExpression" &&
                isFactory(init, callee, scopes, created.has(name))) {
                // e.g. a template called once, inlined as its call's function
                const names = id.type === "ArrayPattern" ?
                    id.elements.map(e => (e?.type === "Identifier" ? e.name : ""))
                    : undefined;
                if (!names || namesReturnedLocals(names, callee, scopes)) {
                    return {
                        kind: "factory",
                        name: names ? names.join(", ") : name,
                        node,
                        call: init,
                        fn: callee,
                        returnsValue: created.has(name),
                        names
                    };
                }
            }
        }
    }
    return { kind: "value", name, node };
};
// a template called once becomes its call's function, flattened as a factory
const withTemplatesInlined = (code) => {
    const { program, errors } = parseUnits(code);
    if (errors.length)
        return;
    const scopes = new ModuleScopes(program);
    const s = new MagicString(code);
    const names = [];
    for (const statement of program.body) {
        if (statement.type !== "VariableDeclaration" ||
            statement.declarations.length !== 1)
            continue;
        const { id, init: fn } = statement.declarations[0];
        if (fn?.type !== "ArrowFunctionExpression" || !returnedLengthOf(fn))
            continue;
        const references = scopes.bindingsById.get(id)?.references ?? [];
        const callee = references[0]?.id;
        const call = callee?.parent;
        const declarator = call?.parent;
        if (references.length === 1 &&
            call?.type === "CallExpression" &&
            call.callee === callee &&
            declarator?.type === "VariableDeclarator" &&
            declarator.init === call &&
            (declarator.id.type === "Identifier" ||
                declarator.id.type === "ArrayPattern") &&
            statementOf(declarator).parent?.type === "Program") {
            s.overwrite(callee.start, callee.end, `(${code.slice(fn.start, fn.end)})`);
            s.remove(statement.start, statement.end);
            names.push(id.name);
        }
    }
    return { code: s.toString(), names };
};
const namesReturnedLocals = (names, fn, scopes) => {
    if (!names.every(Boolean) || names.length !== returnedLengthOf(fn))
        return false;
    const body = fn.body.body;
    const returned = body[body.length - 1].argument;
    const bindings = returned.elements.map(e => scopes.byId.get(e)?.binding);
    return (new Set(bindings).size === bindings.length &&
        bindings.every(binding => binding?.scope.node === fn));
};
const returnedLengthOf = (fn) => {
    if ((fn.type !== "ArrowFunctionExpression" &&
        fn.type !== "FunctionExpression") ||
        fn.body?.type !== "BlockStatement")
        return;
    const returned = fn.body.body[fn.body.body.length - 1];
    if (returned?.type !== "ReturnStatement" ||
        returned.argument?.type !== "ArrayExpression" ||
        !returned.argument.elements.every(e => e?.type === "Identifier"))
        return;
    return returned.argument.elements.length;
};
const isFactory = (call, fn, scopes, returnsValue) => {
    if (fn.async || (!returnsValue && !returnedLengthOf(fn)))
        return false;
    let params = fn.params;
    const rest = params[params.length - 1];
    if (rest?.type === "RestElement") {
        if (scopes.bindingsById.get(rest.argument)?.references.length)
            return false;
        params = params.slice(0, -1);
    }
    if (call.arguments.length !== params.length)
        return false;
    const isFlat = params.every((param, i) => {
        const arg = call.arguments[i];
        if (arg.type === "SpreadElement")
            return false;
        if (param.type === "Identifier")
            return true;
        return (param.type === "ObjectPattern" &&
            arg.type === "Identifier" &&
            param.properties.every(p => p.type === "Property" &&
                !p.computed &&
                p.key.type === "Literal" &&
                typeof p.key.value === "number" &&
                p.value.type === "Identifier"));
    });
    if (!isFlat)
        return false;
    // its body runs as the function's, so it can return only at its end
    let returns = 0;
    walk(fn.body, node => {
        if (node.type === "ReturnStatement")
            returns++;
        return node === fn.body || !isFunction(node);
    });
    return returns === 1;
};
const isFunction = (node) => node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration" ||
    node.type === "ClassExpression" ||
    node.type === "ClassDeclaration";
// a token can't run across the text between two spans
const spansContaining = (spans) => {
    const union = [];
    for (const span of [...spans].sort((l, r) => l.start - r.start)) {
        const last = union[union.length - 1];
        if (last && span.start <= last.end)
            last.end = Math.max(last.end, span.end);
        else
            union.push({ start: span.start, end: span.end });
    }
    return token => {
        let low = 0;
        let high = union.length - 1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            if (union[mid].end < token.end)
                low = mid + 1;
            else if (union[mid].start > token.start)
                high = mid - 1;
            else
                return true;
        }
        return false;
    };
};
const pushTo = (map, key, value) => {
    const values = map.get(key);
    if (values)
        values.push(value);
    else
        map.set(key, [value]);
};
// the comma separating two elements, past their parentheses and comments
const commaBetween = (code, start, end) => {
    for (let i = start; i < end; i++) {
        if (code[i] === ",")
            return i;
        if (code.startsWith("/*", i))
            i = code.indexOf("*/", i + 2) + 1;
        else if (code.startsWith("//", i))
            i = code.indexOf("\n", i);
    }
};
