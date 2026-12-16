import { hasArkKind } from "arktype/schema";
import { hashOf } from "arktype/util";
import { writeParseErrorThrower } from "./output.js";
import { operatorOf } from "./scope.js";
import { isFoldable, siteNameOf } from "./sites.js";
// reads what it's passed so no bundler or minifier can tell it needn't: what
// sets the cells a validator reads is kept exactly as long as the validator
export const heldModule = `const held = (validator, ...inputs) => {
	if (inputs.includes(undefined)) throw new Error("A precompiled validator reads a value that isn't set")
	return validator
}

export { held }
`;
export const emptyFactory = () => ({
    params: [],
    spans: [],
    repeats: [],
    inputs: [],
    inert: [],
    bindings: [],
    readsMembers: [],
    holdsCells: false,
    cellInputs: [],
    imports: []
});
export const unplan = (plan, site) => {
    delete plan.exportsByName[plan.namesBySite.get(site)];
    plan.namesBySite.delete(site);
    plan.factoriesBySite.delete(site);
};
export const planFactory = (plan, site, factory, tablesByValue) => {
    const name = `f${siteNameOf(site)}`;
    plan.factoriesBySite.set(site, factory);
    plan.namesBySite.set(site, name);
    if (site.introspection) {
        plan.exportsByName[name] = {
            ...site.introspection,
            data: site.value,
            params: factory.params,
            defaultChecks: site.defaultChecks
        };
        return;
    }
    let table = tablesByValue.get(site.value);
    if (table === undefined)
        tablesByValue.set(site.value, (table = tablesByValue.size));
    plan.exportsByName[name] = {
        type: site.value,
        params: factory.params,
        internedBy: table,
        defaultChecks: site.defaultChecks
    };
};
// a site's validator, or where its definition throws a ParseError, its thrower
export const importFolded = (site, exported, local, created, { validators, specifier, configured, modules, imports, prefix }) => {
    if (site?.parseError) {
        const thrower = writeParseErrorThrower(site.parseError.message, configured, site.progress);
        const throwerSpecifier = `~arktype/${hashOf(thrower)}`;
        modules[throwerSpecifier] = thrower;
        imports[throwerSpecifier] = { default: local };
        return;
    }
    if (!(specifier in modules)) {
        modules[specifier] = validators.code;
        Object.assign(modules, validators.modules);
    }
    const locals = (imports[specifier] ??= {});
    if (created) {
        for (const read of created)
            if (read[0] !== '"')
                locals[read] = `${prefix}_${read}`;
    }
    else
        locals[exported] = local;
};
// a read of an imported validator, passed through what bakes its members
// first, or a dynamic import's namespace once it loads
export const bakeAt = (s, module, read, bake) => {
    if (read.type === "ImportExpression")
        return void s.appendLeft(read.end, `.then(${bake})`);
    const [, parent] = operatorOf(read);
    if (parent?.type === "Property" && parent.shorthand)
        return void s.appendLeft(read.end, `: ${bake}(${module.textOf(read)})`);
    s.prependRight(read.start, `${bake}(`);
    s.appendLeft(read.end, ")");
};
// parameters stay in place, so they evaluate in order, even for a value
export const spliceSite = (s, site, spans, inputs, opener, closer, 
// the text around each span, as the call setting its cell
wrappers) => {
    const replace = (start, end, text) => start === end ? s.appendLeft(start, text) : s.overwrite(start, end, text);
    let start = site.start;
    let separator = opener;
    let closed = "";
    for (const [i, span] of spans.entries()) {
        replace(start, span.start, `${closed}${separator}${wrappers?.[i][0] ?? ""}`);
        start = span.end;
        separator = ", ";
        closed = wrappers?.[i][1] ?? "";
    }
    const read = inputs.map((input, i) => (i ? ", " : separator) + input);
    replace(start, site.end, `${closed}${read.join("")}${closer}`);
};
export const receive = (factory, passedAs, param) => {
    factory.inputs.push(passedAs.expression);
    if (passedAs.imported)
        factory.imports.push(passedAs.imported);
    if (passedAs.binding)
        factory.bindings.push([passedAs.expression, passedAs.binding]);
    factory.params.push(param);
};
const createsValidator = (site) => !site.introspection && !site.parseError && hasArkKind(site.value, "root");
export const runtimeModuleOf = (module, folded, kept, read, inputs, factories) => ({
    module,
    factories,
    folded,
    kept: [
        ...kept,
        ...folded.flatMap(site => (site.definition ? [site.definition] : []))
    ],
    passed: read,
    inputs,
    validators: folded.filter(site => createsValidator(site)),
    modules: folded.filter(site => hasArkKind(site.value, "module")),
    holdsOther: folded.some(site => !createsValidator(site) &&
        !site.introspection &&
        !site.parseError &&
        isFoldable(site.value))
});
const virtualSpecifier = /"(~arktype\/[^"]+)"/g;
// the modules each code reaches, reading each module's imports once
export const reacherOf = (modules) => {
    const importsBySpecifier = {};
    const importsOf = (code) => [...code.matchAll(virtualSpecifier)]
        .map(([, specifier]) => specifier)
        .filter(specifier => specifier in modules);
    return code => {
        const reached = {};
        const pending = [importsOf(code)];
        for (const imports of pending) {
            for (const specifier of imports) {
                if (specifier in reached)
                    continue;
                reached[specifier] = modules[specifier];
                pending.push((importsBySpecifier[specifier] ??= importsOf(modules[specifier])));
            }
        }
        return reached;
    };
};
