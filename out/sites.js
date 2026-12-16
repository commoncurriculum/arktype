import { hasArkKind } from "arktype/schema";
import { hasDomain, hashOf, isThunk, registeredNameOf } from "arktype/util";
import { isTypedFn, keyOf } from "arktype/internal/standalone.ts";
import { isPlainContainer } from "./builtins.js";
import { chainOf, DynamicValue } from "./dynamic.js";
import { contains, enclosingFunctionOf, errorReaders, isArk, staticBodyOf, isRuntimeExport, isIntrospectedProperty, isValidatorMember, memberNameOf } from "./graph.js";
import { createSiteState, findDynamic, isDynamic } from "./interpreter.js";
import { operatorOf } from "./scope.js";
export const findSites = (module, graph, 
// fold json and toJSON() at their own site, as standalone bakes them
foldsIntrospection) => {
    const reads = [];
    // candidates climbing to one node evaluate it once
    const statesByNode = new Map();
    for (const reference of module.scopes.references) {
        const found = rootOf(reference, module, graph);
        if (!found)
            continue;
        const [kind, root, callee] = found;
        const fallbacks = callee ? [root] : [];
        const ends = [];
        const climbed = climb(callee ? operatorOf(root)[1] : root, fallbacks, ends, module, graph);
        const top = (foldsIntrospection && introspectionReadOf(climbed, module, graph)) ||
            climbed;
        let candidate;
        if (top !== root) {
            let state = statesByNode.get(top);
            if (!state)
                statesByNode.set(top, (state = createSiteState(top, module)));
            candidate = {
                kind,
                root,
                fn: enclosingFunctionOf(reference.id),
                state,
                fallbacks,
                ends
            };
            if (callee)
                candidate.callee = callee;
        }
        reads.push({ reference, kind, root, candidate });
    }
    return reads;
};
// sites are judged once every reference is read
export const filterSites = (reads, module, interpreter) => {
    const candidates = [];
    for (const { reference, kind, root, candidate } of reads) {
        const value = kind !== "reference" ? undefined
            : root === reference.id ?
                interpreter.valueOfBinding(reference.binding, module)
                : interpreter.evaluateSite(createSiteState(root, module)).value;
        // reported where it's defined, or data or a RegExp read at runtime
        if (kind === "reference" &&
            (value === undefined || isDynamic(value) || value instanceof RegExp))
            continue;
        if (candidate)
            candidates.push(candidate);
    }
    return candidates.sort((l, r) => depthOf(l.fn) - depthOf(r.fn) ||
        l.state.node.start - r.state.node.start ||
        r.state.node.end - l.state.node.end);
};
const rootOf = (reference, module, graph) => {
    const binding = reference.binding;
    if (!binding || reference.isWrite)
        return;
    const [name, read] = graph.arkExportOf(reference, module) ?? [];
    if (name) {
        return isRuntimeExport(name) || name in errorReaders ?
            undefined
            : [name, read];
    }
    if (isArk(graph.bindingKindOf(binding, module)))
        return ["reference", reference.id];
    const member = arkMemberOf(reference.id, module, graph);
    if (member)
        return ["reference", member];
    const [operand, parent] = operatorOf(reference.id);
    const callee = parent?.type === "MemberExpression" && parent.object === operand ?
        parent
        : reference.id;
    const fn = graph.functionOf(callee, module);
    if (!fn || !staticBodyOf(fn[0]))
        return;
    const [calleeOperand, call] = operatorOf(callee);
    if (graph.composerOf(callee, module) ||
        // e.g. `nullable(User)`, whose kind is what it returns for `User`
        (call?.type === "CallExpression" &&
            call.callee === calleeOperand &&
            isArk(graph.kindOf(call, module))))
        return ["reference", callee, fn];
};
const arkMemberOf = (node, module, graph) => {
    for (;;) {
        const [operand, member] = operatorOf(node);
        if (member?.type !== "MemberExpression" || member.object !== operand)
            return;
        if (isArk(graph.kindOf(member, module)))
            return member;
        node = member;
    }
};
// e.g. `T.json`, `T.expression`, `T.toJsonSchema()` or `$.json`
const introspectionReadOf = (node, module, graph) => {
    const [operand, member] = operatorOf(node);
    if (member?.type !== "MemberExpression" ||
        member.object !== operand ||
        !isArk(graph.kindOf(node, module)))
        return;
    const name = memberNameOf(member);
    if (isIntrospectedProperty(name))
        return member;
    if (name !== "toJSON" && name !== "toJsonSchema")
        return;
    const [callee, call] = operatorOf(member);
    return call?.type === "CallExpression" && call.callee === callee ?
        call
        : undefined;
};
// e.g. `A.and(B).array()` from `A`
const climb = (root, fallbacks, ends, module, graph) => {
    let top = root;
    for (;;) {
        const composer = graph.composerOf(top, module);
        if (!composer)
            return top;
        if (composer.type !== "MemberExpression")
            fallbacks.push(top);
        else if (isValidatorMember(memberNameOf(composer)))
            ends.push(top);
        top = composer;
    }
};
const depthOf = (fn) => {
    let depth = 0;
    for (let node = fn; node; node = enclosingFunctionOf(node))
        depth++;
    return depth;
};
// a cyclic Type's hash holds registry counters, so name by position
export const siteNameOf = (site) => hashOf(site.parseError ?
    [site.parseError.message, ...(site.progress ?? [])].join("\n")
    : `${site.start}`);
export const rangeOf = (span) => `${span.start}:${span.end}`;
export const rangesOf = (sites) => new Map(sites.map(site => [rangeOf(site), site]));
// AST nodes nest, so an ancestor's range suffices
export const isWithin = (node, ranges) => {
    for (let n = node; n; n = n.parent)
        if (ranges.has(rangeOf(n)))
            return true;
    return false;
};
export const isFoldable = (value) => hasArkKind(value, "root") ||
    hasArkKind(value, "module") ||
    hasArkKind(value, "scope") ||
    hasArkKind(value, "generic") ||
    isTypedFn(value);
// the Type, for a site reading its introspection
export const createdBy = (site) => isFoldable(site.value) ? site.value : site.introspection?.type;
export const exportedRootsOf = (value) => {
    let module = value;
    if (hasArkKind(value, "scope")) {
        try {
            module = value.export();
        }
        catch {
            // a scope whose export throws defines no Type
            return [];
        }
    }
    return hasArkKind(module, "module") ? rootsIn(module) : [];
};
export const rootsIn = (value) => [...arkObjectsIn(value)].filter(member => hasArkKind(member, "root"));
// e.g. a Module and each Type it holds
export const arkObjectsIn = (value, result = new Set()) => {
    if (!isFoldable(value) || result.has(value))
        return result;
    result.add(value);
    if (hasArkKind(value, "module"))
        for (const member of Object.values(value))
            arkObjectsIn(member, result);
    if (isTypedFn(value)) {
        arkObjectsIn(value.params, result);
        arkObjectsIn(value.returns, result);
    }
    return result;
};
export const standInKindOf = (value) => hasArkKind(value, "scope") ? "Scope"
    : hasArkKind(value, "generic") ? "Generic"
        : undefined;
// e.g. `{ s: $ }`
export const heldStandInOf = (value, seen = new Set()) => {
    if (!isPlainContainer(value) || seen.has(value))
        return;
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
        const held = Reflect.get(value, key);
        const kind = standInKindOf(held) ?? heldStandInOf(held, seen);
        if (kind)
            return kind;
    }
};
export const thunksIn = (value, thunks = [], seen = new Set()) => {
    if (isThunk(value))
        thunks.push(value);
    else if (isPlainContainer(value) && !seen.has(value)) {
        seen.add(value);
        for (const v of Object.values(value))
            thunksIn(v, thunks, seen);
    }
    return thunks;
};
export const holdsValidate = (value, fn, seen = new Set()) => {
    if (!isPlainContainer(value) || seen.has(value))
        return false;
    seen.add(value);
    const standard = Reflect.get(value, "~standard");
    return ((isPlainContainer(standard) && Reflect.get(standard, "validate") === fn) ||
        Object.values(value).some(v => holdsValidate(v, fn, seen)));
};
export const refuse = (site, reasons) => {
    site.status = "rejected";
    site.reasons = reasons;
    site.value = undefined;
    site.roots = [];
    site.holes = [];
    site.called = [];
    site.inputs = [];
    site.references = [];
    return site;
};
export const refuseDynamic = (site, dynamic) => refuse(site, chainOf(dynamic));
export const rejectionOf = (state) => state.error instanceof DynamicValue ? state.error
    : state.error === undefined ? findDynamic(state.value)
        : undefined;
export const textOfInput = (input) => [input.name, ...input.path.map(String)].join(".");
export const isCoveredBy = (input, existing) => input.kind === existing.kind &&
    input.file === existing.file &&
    input.name === existing.name &&
    existing.path.length <= input.path.length &&
    existing.path.every((k, i) => input.path[i] === k);
// e.g. "default" for `T.default("free")`, a key's definition a validator lacks
export const keyedMethodOf = (site) => Array.isArray(site.value) ?
    /\.(default|optional)$/.exec(site.unavailableRead ?? "")?.[1]
    : undefined;
export const methodMembers = ["traverse", "from", "toString"];
// a site in a function an enclosing site calls at build is folded
export const isFolded = (candidate, candidates, interpreter) => !!candidate.fn &&
    candidates.some(outer => outer !== candidate &&
        outer.state.interpreted.has(candidate.fn) &&
        contains(outer.state.node, candidate.fn) &&
        !outer.state.holes.some(hole => hasDomain(hole, "object") &&
            interpreter.standIns.get(hole)?.node === candidate.fn &&
            isHeld(hole, outer.state, interpreter)));
// a function arktype only calls while defining a type isn't part of it
export const isHeld = (hole, site, interpreter) => !interpreter.calledIn(site, hole, true) ||
    registeredNameOf(hole) !== undefined ||
    holdsHole(site.introspection?.type ?? site.value, hole);
// e.g. the narrow of `type("string | undefined").narrow(isSet)`, which arktype
// calls to decide `undefined` and keeps to check each string
export const holdsHole = (value, hole) => (hasArkKind(value, "root") || hasArkKind(value, "module")) &&
    keyOf(value)[1].includes(hole);
