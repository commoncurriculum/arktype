import { $ark, applyCyclic, ArkTraversal, hasArkKind, InternalTraversal, withContextOf } from "arktype/schema";
import { ArkErrors, shareConfig } from "arktype/schema/runtime";
import { arkKind, hasDomain, includes, printable } from "arktype/util";
import { configure } from "arktype/internal/config.js";
import { introspectionMembers, keywordMetas } from "arktype/internal/standalone.ts";
import { keptIssuesOf, pathKeyOf, thrownIssuesOf } from "./issues.js";
// it compares what each site does at its call, holding what arktype returns
$ark.eagerTypes = true;
shareConfig(configure);
const outcomeOf = (run) => {
    try {
        return { value: run() };
    }
    catch (e) {
        return { thrown: e };
    }
};
const settle = (outcome) => {
    if ("thrown" in outcome)
        throw outcome.thrown;
    return failureByErrors.get(outcome.value) ?? outcome.value;
};
const precompiledByShadowed = new WeakMap();
const originalByShadowed = new WeakMap();
// two sites returning one Type and one validator return one value, as arktype's do
const shadowedByPair = new WeakMap();
// arktype reads what it holds as itself, like a Type a helper composes
let arktypeDepth = 0;
const inArktype = (run) => {
    arktypeDepth++;
    try {
        return run();
    }
    finally {
        arktypeDepth--;
    }
};
// e.g. `type(fields)` with `fields = { name: Name }`
const swappedOf = (value, byShadowed, seen) => {
    if (value === null ||
        (typeof value !== "object" && typeof value !== "function"))
        return value;
    if (byShadowed.has(value))
        return byShadowed.get(value);
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null)
        return value;
    if (seen.has(value))
        return seen.get(value);
    seen.set(value, value);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    let isSwapped = false;
    for (const k of Reflect.ownKeys(descriptors)) {
        const descriptor = descriptors[k];
        if (!("value" in descriptor))
            continue;
        const result = swappedOf(descriptor.value, byShadowed, seen);
        if (result === descriptor.value)
            continue;
        descriptor.value = result;
        isSwapped = true;
    }
    if (!isSwapped)
        return value;
    const copy = Object.defineProperties(Array.isArray(value) ? [] : Object.create(proto), descriptors);
    seen.set(value, copy);
    return Object.isFrozen(value) ? Object.freeze(copy) : copy;
};
export const shadow = (site, precompile, define, callbacks, proved, ...args) => shadowUnder({}, site, precompile, define, callbacks, proved, ...args);
export const shadowUnder = (contract, site, precompile, define, 
// indices of the args a validation calls
callbacks, 
// those of them a build proved can't tell what ctx they're passed
proved, ...args) => {
    const passed = args.map((arg, i) => callbacks.includes(i) ? callbackOf(arg, proved.includes(i)) : arg);
    const swappedBy = (byShadowed) => {
        const seen = new Map();
        return passed.map(arg => swappedOf(arg, byShadowed, seen));
    };
    return shadowOf(contract, site, () => inArktype(() => define(...swappedBy(originalByShadowed))), () => precompile(...swappedBy(precompiledByShadowed)));
};
const shadowOf = (contract, site, define, precompile) => {
    const defined = outcomeOf(define);
    const precompiled = outcomeOf(precompile);
    // e.g. `type(User, "|", Num).exclude(Num)` returns the Proxy arktype held
    const original = "value" in defined ?
        (originalByShadowed.get(defined.value) ?? defined.value)
        : undefined;
    const pair = {
        contract,
        site,
        original,
        counterpart: "value" in precompiled ? precompiled.value : undefined
    };
    const isType = hasArkKind(original, "root");
    // e.g. not a validator, where arktype threw creating its Type
    const isData = "value" in defined && !isHeld(original) && typeof original !== "function";
    const observeCreation = (outcome) => "thrown" in outcome ? { threw: thrownOf(outcome.thrown) }
        : isType && contract.members?.meta !== false ?
            { meta: bakedMetaOf(outcome.value) }
            : isData ? { value: withoutSuffixes(outcome.value) }
                : {};
    compare(pair, "creation", inArktype(() => observeCreation(defined)), observeCreation(precompiled));
    if ("thrown" in defined)
        throw defined.thrown;
    if (isData)
        return original;
    const byCounterpart = shadowedByPair.get(original) ?? new WeakMap();
    shadowedByPair.set(original, byCounterpart);
    const existing = byCounterpart.get(pair.counterpart);
    if (existing)
        return existing;
    const shadowed = new Proxy(original, isType ? typeHandlerOf(pair)
        : isHeld(original) ? heldHandlerOf(pair)
            // e.g. a TypedFn, whose implementation is a callback
            : {
                ...heldHandlerOf(pair),
                apply: (target, self, args) => arktypeDepth ?
                    Reflect.apply(target, self, args)
                    : validateBoth(pair, "call", args, { isWritten: true }, (fn, args) => Reflect.apply(fn, self, args))
            });
    byCounterpart.set(pair.counterpart, shadowed);
    precompiledByShadowed.set(shadowed, pair.counterpart);
    originalByShadowed.set(shadowed, original);
    return shadowed;
};
const thrownOf = (e) => (e instanceof Error ? String(e) : e);
// a validator bakes a Type's meta, but not a keyword's
const bakedMetaOf = (t) => {
    const meta = t?.meta;
    return meta && keywordMetas().has(meta) ? {} : meta;
};
// known by arkKind, as an errors "none" runtime's don't extend the runtime's
const isErrors = (value) => value instanceof ArkErrors || hasArkKind(value, "errors");
// a Standard Schema failure, compared as errors holding its issues
const failureByErrors = new WeakMap();
const asErrors = (result) => {
    if (!result.issues)
        return result;
    const errors = {
        [arkKind]: "errors",
        issues: result.issues,
        _: result.issues
    };
    failureByErrors.set(errors, result);
    return errors;
};
const validatedMembers = ["allows", "assert", "traverse", "from"];
const introspectedMembers = ["toJSON", "toJsonSchema", "toString"];
// e.g. json off a validator whose build doesn't bake it, which the development runtime throws for
const isUnbaked = (counterpart, k) => typeof counterpart === "function" &&
    !Object.getOwnPropertyDescriptor(counterpart, k) &&
    (includes(introspectionMembers, k) ||
        !!Object.getOwnPropertyDescriptor(Object.getPrototypeOf(counterpart), k)
            ?.get);
const droppableMembers = [
    "assert",
    "traverse",
    "from",
    "withContext",
    "meta",
    "~standard"
];
const typeHandlerOf = (pair) => {
    const membersByKey = Object.create(null);
    // allows runs no morph, so only a validation that can write the input copies it
    const isWritten = inArktype(() => pair.original.tfs);
    const validator = (...path) => (data) => validateBoth(pair, path.join(".") || "call", data, { isWritten: path[0] !== "allows" && isWritten }, (t, data) => path[0] === "~standard" ? asErrors(readAt(t, path, [data]))
        : path.length ? readAt(t, path, [data])
            : t(data));
    const introspector = (...path) => (...args) => introspect(pair, path, args);
    const memberOf = (target, k) => {
        const counterpart = pair.counterpart;
        if (includes(droppableMembers, k) && !(k in counterpart))
            return boundTo(target, checkedMember(pair, target, k));
        if (includes(validatedMembers, k))
            return validator(k);
        if (includes(introspectedMembers, k) &&
            !isUnbaked(counterpart, k) &&
            "value" in outcomeOf(() => counterpart[k]))
            return introspector(k);
        if (k === "meta") {
            if (keywordMetas().has(target.meta)) {
                compare(pair, "meta", target.meta, counterpart.meta, "since its validator doesn't bake a keyword's");
            }
            // arktype holds the recorder of each function the program passed
            const meta = { ...target.meta };
            for (const k in meta)
                meta[k] = callbackByWrapper.get(meta[k]) ?? meta[k];
            return Object.freeze(meta);
        }
        // bound over this proxy's members, so each call it makes compares both
        if (k === "withContext") {
            return (context) => withContextOf(Object.assign(validator(), {
                assert: validator("assert"),
                allows: validator("allows"),
                "~standard": memberOf(target, "~standard")
            }), context);
        }
        if (k === "~standard") {
            const { validate, ...standard } = counterpart["~standard"];
            return {
                ...standard,
                validate: validate && validator("~standard", "validate"),
                ...("jsonSchema" in standard && {
                    jsonSchema: {
                        input: introspector("~standard", "jsonSchema", "input"),
                        output: introspector("~standard", "jsonSchema", "output")
                    }
                })
            };
        }
        return boundTo(target, checkedMember(pair, target, k));
    };
    return {
        apply: (target, self, args) => arktypeDepth ? Reflect.apply(target, self, args) : validator()(args[0]),
        has: hasOf(pair),
        get: (target, k) => {
            if (arktypeDepth)
                return boundTo(target, Reflect.get(target, k, target));
            // a getter, read anew
            if (k === "json" || k === "expression" || k === "description")
                return introspect(pair, [k]);
            if (k in membersByKey)
                return membersByKey[k];
            const member = inArktype(() => memberOf(target, k));
            membersByKey[k] = member;
            return member;
        }
    };
};
const checkedMember = (pair, target, k, observation = `reading ${String(k)}`) => {
    const value = inArktype(() => Reflect.get(target, k, target));
    const read = outcomeOf(() => isUnbaked(pair.counterpart, k) ? undefined : (pair.counterpart[k]));
    if (value !== undefined && ("thrown" in read || read.value === undefined)) {
        fail(pair, observation, printable(typeof value), "thrown" in read ? `throws ${thrownOf(read.thrown)}` : "undefined", "since its validator lacks it");
    }
    return value;
};
const hasOf = (pair) => (target, k) => {
    // e.g. `"json" in T`, false for a validator whose build drops it
    if (!arktypeDepth &&
        !(Reflect.has(target, k) &&
            hasDomain(pair.counterpart, "object") &&
            k in pair.counterpart &&
            !isUnbaked(pair.counterpart, k)))
        checkedMember(pair, target, k, `checking for ${String(k)} with in`);
    return Reflect.has(target, k);
};
const readAt = (t, path, args) => {
    const holder = path.slice(0, -1).reduce((o, k) => o[k], t);
    const k = path[path.length - 1];
    return args ? holder[k](...args) : holder[k];
};
// binds a method, as describe() selects nodes by `this`
const boundTo = (target, value) => (typeof value === "function" &&
    Object.getPrototypeOf(value) === Function.prototype &&
    !("prototype" in value)) ?
    new Proxy(value, {
        apply: (method, _, args) => inArktype(() => Reflect.apply(method, target, args))
    })
    : value;
// e.g. a Module, Scope or Generic, whose members its validator must have
const heldHandlerOf = (pair) => {
    const membersByKey = Object.create(null);
    return {
        get: (target, k) => {
            if (arktypeDepth)
                return Reflect.get(target, k);
            const value = checkedMember(pair, target, k);
            if (!hasArkKind(value, "root") && !isHeld(value))
                return boundTo(target, value);
            return (membersByKey[k] ??= shadowOf(pair.contract, `${pair.site}.${String(k)}`, () => value, () => pair.counterpart[k]));
        },
        has: hasOf(pair),
        // e.g. a Generic, which a validator holds as a reference it can't call
        apply: (target, self, args) => arktypeDepth ?
            inArktype(() => Reflect.apply(target, self, args))
            : fail(pair, "calling it", printable("function"), printable(typeof pair.counterpart), "since its validator can't be called")
    };
};
const isHeld = (value) => hasArkKind(value, "module") ||
    hasArkKind(value, "scope") ||
    hasArkKind(value, "generic");
// a member read, like json, or called, compared without registry suffixes
const introspect = (pair, path, args) => {
    const read = (t) => readAt(t, path, args);
    const observed = (outcome) => "thrown" in outcome ?
        observe(outcome)
        : observe({ value: withoutSuffixes(outcome.value) });
    const arktype = inArktype(() => outcomeOf(() => read(pair.original)));
    const member = outcomeOf(() => isUnbaked(pair.counterpart, path[0]) ? undefined : (readAt(pair.counterpart, path)));
    const isBaked = "value" in member && member.value !== undefined;
    compare(pair, `${path.join(".")}${args ? "()" : ""}`, observed(arktype), observed(isBaked ? outcomeOf(() => read(pair.counterpart)) : member), isBaked ? undefined : "since its validator doesn't bake it");
    return settle(arktype);
};
const withoutSuffixes = (json) => json === undefined ? json : (JSON.parse(JSON.stringify(json).replace(/(\$ark\.\w+)\$\d+/g, "$1")));
// the validation recording or replaying callbacks, unset while one runs
let validation;
const wrapperByCallback = new WeakMap();
const callbackByWrapper = new WeakMap();
const provedCallbacks = new WeakSet();
// one per function, so its `name`, `length` and identity are the program's
const callbackOf = (value, isProved) => {
    if (typeof value !== "function")
        return value;
    if (isProved)
        provedCallbacks.add(value);
    let wrapper = wrapperByCallback.get(value);
    if (!wrapper) {
        wrapper = new Proxy(value, {
            apply: (target, receiver, args) => !validation || validation.phase === "run" ?
                settle(outcomeOfCall(target, receiver, args))
                : validation.phase === "record" ?
                    record(validation, target, receiver, args)
                    : replay(validation, target, receiver, args)
        });
        wrapperByCallback.set(value, wrapper);
        callbackByWrapper.set(wrapper, value);
    }
    return wrapper;
};
const outcomeOfCall = (callee, receiver, args) => {
    const outerValidation = validation;
    const outerDepth = arktypeDepth;
    validation = undefined;
    arktypeDepth = 0;
    try {
        return outcomeOf(() => Reflect.apply(callee, receiver, args));
    }
    finally {
        validation = outerValidation;
        arktypeDepth = outerDepth;
    }
};
const ctxOf = (args) => args.find((arg) => arg instanceof InternalTraversal);
const ctxStateOf = (ctx, copied) => ctx && {
    path: [...ctx.path],
    errN: ctx.errN,
    errors: ctx._errors?._.map(e => [e.code, ...e.path]) ?? [],
    data: copied?.get(ctx.data) ?? ctx.data
};
const record = (current, callee, receiver, args) => {
    const copied = new Map();
    const copies = current.isCopied ? args.map(arg => copyOf(arg, copied)) : undefined;
    const ctx = ctxOf(args);
    const ctxState = ctxStateOf(ctx, copied);
    const outcome = outcomeOfCall(callee, receiver, args);
    const copiedAfter = new Map();
    // e.g. a key set to a new object that prints alike, which assignment repeats too
    const originalByCopy = new Map([...copied].map(([o, c]) => [c, o]));
    const written = (copies ?? []).flatMap((copy, i) => (copy !== uncopyable &&
        !isAlike(copy, args[i], { counterparts: originalByCopy, isCopy: true })) ?
        [copyOf(args[i], copiedAfter)]
        : []);
    const result = "value" in outcome && copies ?
        copyOf(outcome.value, copiedAfter)
        : uncopyable;
    const isRepeated = ctx?.errN !== ctxState?.errN ||
        !isReplayable({ copies, copied, copiedAfter, written, result });
    current.calls.push({
        callee,
        receiver,
        args,
        copies,
        copied,
        copiedAfter,
        written,
        ctx: ctxState,
        root: ctx?.root,
        outcome,
        result,
        isRepeated
    });
    return settle(outcome);
};
// e.g. not a key moved or a Date's time set
const isReplayable = (call) => {
    if (!call.written.length)
        return true;
    if (call.written.includes(uncopyable))
        return false;
    const counterparts = new Map();
    for (const copy of call.copies ?? [])
        copyOf(copy, counterparts);
    relate(counterparts, call.copied);
    const states = [...call.written, call.result];
    const replayed = outcomeOf(() => {
        writeAll(call, counterparts);
        return states.map(state => copyOf(state, counterparts));
    });
    return ("value" in replayed &&
        isAlike(states, replayed.value, { counterparts: new Map(), isCopy: true }));
};
// e.g. an in-place morph's, through its arguments or what it returned
const writeAll = (call, counterparts) => {
    relate(counterparts, call.copiedAfter);
    if (!call.written.length)
        return;
    // e.g. not ctx.root's, which the call reached but didn't receive
    const received = new Set();
    for (const [o, c] of call.copiedAfter)
        if (call.copied.has(o))
            received.add(c);
    const visited = new Set();
    for (const state of [...call.written, call.result])
        writeOnto(state, counterparts, received, visited);
};
const replay = (current, callee, receiver, args) => {
    const call = current.calls[current.replayed++];
    const ctx = ctxOf(args);
    const ctxState = ctxStateOf(ctx);
    const { counterparts } = current;
    if (call)
        relate(counterparts, call.copied);
    const originals = new Map();
    // e.g. a cyclic node's, piped from a parsed string, which no copy holds
    if (call && hasDomain(call.root, "object") && !counterparts.has(call.root))
        counterparts.set(call.root, ctx?.root);
    const readsCtx = !provedCallbacks.has(callee);
    const isOtherRoot = readsCtx &&
        !!call &&
        !Object.is(counterparts.get(call.root) ?? call.root, ctx?.root);
    // e.g. an argument's copy, as arktype passed it before the call wrote it
    const corresponds = (original, counterpart, copy) => isAlike(copy === undefined || copy === uncopyable ? original : copy, counterpart, { counterparts, isCopy: true, originals });
    if (!call ||
        call.callee !== callee ||
        !isAlike(call.receiver, receiver, { counterparts }) ||
        (readsCtx &&
            (call.args.length !== args.length ||
                isOtherRoot ||
                !corresponds(call.ctx, ctxState))) ||
        call.args.some((arg, i) => !(arg instanceof InternalTraversal) &&
            !corresponds(arg, args[i], call.copies?.[i]))) {
        if (current.skipsApply) {
            current.phase = "run";
            return settle(outcomeOfCall(callee, receiver, args));
        }
        current.mismatch ??= [
            call ? describeCall(call) : "makes no call",
            `${describeCall({ callee, args, ctx: ctxState })}${isOtherRoot ? " with another ctx.root" : ""}`
        ];
        throw mismatched;
    }
    relate(counterparts, call.copied);
    if (call.isRepeated) {
        const outcome = outcomeOfCall(callee, receiver, args);
        // as the call left it, since arktype's later calls can write what it returned
        const recorded = "value" in call.outcome && call.result !== uncopyable ?
            { value: call.result }
            : call.outcome;
        if (!isAlike(observe(recorded), observe(outcome), {
            counterparts: new Map(),
            isCopy: true
        })) {
            current.mismatch ??= [
                `${describeCall(call)}, which gives ${printable(observe(recorded))}`,
                `${describeCall({ callee, args })}, which gives ${printable(observe(outcome))}`
            ];
            throw mismatched;
        }
        return settle(outcome);
    }
    writeAll(call, counterparts);
    if ("thrown" in call.outcome)
        throw call.outcome.thrown;
    const result = call.result === uncopyable ?
        call.outcome.value
        : copyOf(call.result, counterparts);
    relate(counterparts, call.copiedAfter);
    return result;
};
const relate = (counterparts, copied) => {
    for (const [original, copy] of copied) {
        const counterpart = counterparts.get(original) ?? counterparts.get(copy);
        if (counterpart === undefined)
            continue;
        counterparts.set(original, counterpart);
        counterparts.set(copy, counterpart);
    }
};
const writeOnto = (state, counterparts, received, visited = new Set()) => {
    if (!hasDomain(state, "object") || visited.has(state))
        return;
    visited.add(state);
    const values = state;
    for (const k of Reflect.ownKeys(state))
        writeOnto(values[k], counterparts, received, visited);
    // e.g. an object the call created, standing for none of the validator's
    if (!received.has(state))
        return;
    const target = counterparts.get(state);
    for (const k of Reflect.ownKeys(target))
        if (!Object.prototype.hasOwnProperty.call(state, k))
            delete target[k];
    for (const k of Reflect.ownKeys(state)) {
        const next = copyOf(values[k], counterparts);
        if (!Object.is(target[k], next))
            target[k] = next;
    }
};
const describeCall = (call) => `calls ${call.callee.name || "a function"}(${call.args
    .map((arg, i) => arg instanceof InternalTraversal ?
    `ctx ${printable(call.ctx)}`
    : printable(call.copies?.[i] === uncopyable ? arg : (call.copies?.[i] ?? arg)))
    .join(", ")})`;
// thrown through the validator, which a mismatch in its calls stops
const mismatched = Symbol("mismatched");
const validateBoth = (pair, member, data, { isWritten }, run) => {
    const counterparts = new Map();
    const copy = isWritten ? copyOf(data, counterparts) : uncopyable;
    // e.g. ctx.root, which both sides share where it isn't copied
    if (copy === uncopyable && hasDomain(data, "object"))
        counterparts.set(data, data);
    const current = {
        phase: "record",
        skipsApply: false,
        calls: [],
        replayed: 0,
        counterparts,
        isCopied: copy !== uncopyable,
        mismatch: undefined
    };
    const outer = validation;
    validation = current;
    let arktype;
    let precompiled;
    try {
        arktype = inArktype(() => outcomeOf(() => run(pair.original, data)));
        current.phase = "replay";
        current.skipsApply = pair.contract.errors === "none" && fails(arktype);
        precompiled = outcomeOf(() => run(pair.counterpart, current.isCopied ? copy : data));
    }
    finally {
        validation = outer;
    }
    // errors "first" stops at any one issue, before calls arktype makes after it
    const stopsEarly = pair.contract.errors === "first" && fails(arktype);
    const unreplayed = current.skipsApply || stopsEarly ?
        undefined
        : current.calls[current.replayed];
    current.mismatch ??= unreplayed && [describeCall(unreplayed), "makes no call"];
    const observation = () => `${member}(${printable(data)})${isWritten ? ", the input as arktype's morphs left it" : ""}`;
    const reason = isWritten && !current.isCopied ?
        "which its validator received too, since it can't be copied"
        : undefined;
    if (current.mismatch)
        fail(pair, observation(), ...current.mismatch, reason);
    const writesInput = !!pair.contract.mutatesInput;
    const arktypeObserved = inArktype(() => observe(arktype, { writesInput }));
    const precompiledObserved = observe(precompiled, { writesInput });
    // errors "none" fails with one root issue, compared without its data
    if (current.skipsApply) {
        arktypeObserved.issues = [{ code: "predicate", path: [] }];
        const { issues } = precompiledObserved;
        if (issues) {
            precompiledObserved.issues = issues.map(({ code, path }) => ({
                code,
                path
            }));
        }
    }
    if (stopsEarly) {
        const { issues } = precompiledObserved;
        const { issues: all } = inArktype(() => observe(arktype, { writesInput, grouped: false }));
        const found = issues &&
            (firstIssueOf(issues, all, counterparts) ??
                (hasArkKind(pair.original, "root") ?
                    firstIssueOf(issues, comparedOf(allIssuesOf(pair.original, data), writesInput), counterparts)
                    : undefined));
        if (found)
            arktypeObserved.issues = found;
    }
    // a validator writing its input in place leaves it unlike arktype's
    if (current.isCopied && !pair.contract.mutatesInput && !current.skipsApply) {
        arktypeObserved.input = data;
        precompiledObserved.input = copy;
    }
    compare(pair, observation, arktypeObserved, precompiledObserved, reason, counterparts);
    return settle(arktype);
};
const fails = (outcome) => "thrown" in outcome ?
    thrownIssuesOf(outcome.thrown) !== undefined
    : isErrors(outcome.value);
// the issues errors "all" finds, any of which errors "first" can return
const allIssuesOf = (original, data) => inArktype(() => {
    const ctx = new ArkTraversal(data, original.$.cfg);
    if (original.hasAlias)
        applyCyclic(original, data, ctx);
    else
        original.tApply(data, ctx);
    return ctx._errors ? keptIssuesOf(ctx._errors, false) : [];
});
// arktype's issues alike a first-issue validator's, all at one path
const firstIssueOf = (found, issues, counterparts) => {
    const unmatched = [...issues];
    const matched = [];
    for (const issue of found) {
        const i = unmatched.findIndex(candidate => pathKeyOf(candidate.path) === pathKeyOf(found[0].path) &&
            isAlike(candidate, issue, { counterparts: new Map(counterparts) }));
        if (i === -1)
            return;
        matched.push(...unmatched.splice(i, 1));
    }
    return matched.length ? matched : undefined;
};
const observe = (outcome, { writesInput = false, grouped = true } = {}) => {
    if ("thrown" in outcome) {
        const issues = thrownIssuesOf(outcome.thrown, grouped);
        return issues ?
            { threw: "TraversalError", issues: comparedOf(issues, writesInput) }
            : { threw: thrownOf(outcome.thrown) };
    }
    const { value } = outcome;
    return isErrors(value) ?
        { issues: comparedOf(keptIssuesOf(value, grouped), writesInput) }
        : { out: value };
};
// writing its input, a validator can change data an issue holds
const comparedOf = (issues, writesInput) => writesInput ?
    issues.map(issue => hasDomain(issue.data, "object") ? { ...issue, data: undefined } : issue)
    : issues;
const compare = (pair, 
// e.g. a validation's, printing its input only where they differ
observation, arktype, precompiled, reason, counterparts = new Map()) => {
    if (!isAlike(arktype, precompiled, { counterparts, originals: new Map() })) {
        fail(pair, typeof observation === "string" ? observation : observation(), printable(arktype), printable(precompiled), reason);
    }
};
const fail = (pair, observation, arktype, precompiled, reason = arktype === precompiled ? "though each prints alike" : undefined) => {
    const error = new Error(`${pair.site} diverges from arktype at ${observation}${reason ? `, ${reason}` : ""}: arktype gives ${arktype}, its validator ${precompiled}`);
    // also raised where a fallback or `expect(...).toThrow()` can't catch it
    queueMicrotask(() => {
        throw error;
    });
    throw error;
};
const uncopyable = Symbol("uncopyable");
// copyable prototypes, unlike an instance's private fields or slots
const copiedProtos = [
    Object.prototype,
    null,
    Array.prototype,
    Date.prototype,
    Map.prototype,
    Set.prototype
];
const copyOf = (value, seen) => {
    const size = seen.size;
    try {
        return copyOrThrow(value, seen);
    }
    catch {
        for (const k of [...seen.keys()].slice(size))
            seen.delete(k);
        return uncopyable;
    }
};
const copyOrThrow = (value, seen) => {
    if (typeof value === "function")
        throw uncopyable;
    if (typeof value !== "object" || value === null)
        return value;
    if (seen.has(value))
        return seen.get(value);
    const proto = Object.getPrototypeOf(value);
    if (!copiedProtos.includes(proto))
        throw uncopyable;
    const copy = Array.isArray(value) ? []
        : value instanceof Date ? new Date(value.getTime())
            : value instanceof Map || value instanceof Set ? new proto.constructor()
                : Object.create(proto);
    seen.set(value, copy);
    if (value instanceof Map) {
        for (const [k, v] of value)
            copy.set(copyOrThrow(k, seen), copyOrThrow(v, seen));
    }
    if (value instanceof Set)
        for (const v of value)
            copy.add(copyOrThrow(v, seen));
    if (isIndexed(value)) {
        for (let i = 0; i < value.length; i++)
            copy.push(copyOrThrow(value[i], seen));
    }
    else {
        for (const k of Reflect.ownKeys(value)) {
            const descriptor = Object.getOwnPropertyDescriptor(value, k);
            if (!("value" in descriptor))
                throw uncopyable;
            const copied = copyOrThrow(descriptor.value, seen);
            if (descriptor.writable &&
                descriptor.enumerable &&
                descriptor.configurable)
                copy[k] = copied;
            else
                Object.defineProperty(copy, k, { ...descriptor, value: copied });
        }
    }
    if (Object.isFrozen(value))
        Object.freeze(copy);
    else if (!Object.isExtensible(value))
        Object.preventExtensions(copy);
    return copy;
};
const isIndexed = (value) => {
    if (!Array.isArray(value) ||
        Object.keys(value).length !== value.length ||
        Object.getOwnPropertySymbols(value).length)
        return false;
    for (let i = 0; i < value.length; i++)
        if (!(i in value))
            return false;
    return true;
};
const comparedProtos = [
    ...copiedProtos,
    RegExp.prototype,
    Error.prototype
];
// functions are alike, as the runtime holds its own copies
const isAlike = (l, r, likeness, compared = new Set()) => {
    const { counterparts, isCopy, originals } = likeness;
    if (typeof l === "function" || typeof r === "function")
        return typeof l === typeof r;
    if (!hasDomain(l, "object") || !hasDomain(r, "object"))
        return Object.is(l, r);
    const counterpart = counterparts.get(l);
    // an object both sides share, like an input neither copies
    if (l === r)
        return counterpart === undefined || counterpart === r;
    if (counterpart === undefined)
        counterparts.set(l, r);
    else if (counterpart !== r)
        return false;
    if (originals) {
        if ((originals.get(r) ?? l) !== l)
            return false;
        originals.set(r, l);
    }
    if (compared.has(l))
        return true;
    compared.add(l);
    const alike = (left, right) => isAlike(left, right, likeness, compared);
    const proto = Object.getPrototypeOf(l);
    if (proto !== Object.getPrototypeOf(r) ||
        (isCopy && Object.isExtensible(l) !== Object.isExtensible(r)))
        return false;
    if (l instanceof Date)
        return Object.is(l.getTime(), r.getTime());
    if (l instanceof RegExp || l instanceof Error)
        return String(l) === String(r);
    if (!comparedProtos.includes(proto) && String(l) !== String(r))
        return false;
    if ((l instanceof Map || l instanceof Set) &&
        !alike([...l], [...r]))
        return false;
    if (isIndexed(l)) {
        return (isIndexed(r) && l.length === r.length && l.every((v, i) => alike(v, r[i])));
    }
    const lKeys = Reflect.ownKeys(l);
    const rKeys = Reflect.ownKeys(r);
    return (lKeys.length === rKeys.length &&
        lKeys.every((k, i) => {
            if (k !== rKeys[i])
                return false;
            const lDescriptor = Object.getOwnPropertyDescriptor(l, k);
            const rDescriptor = Object.getOwnPropertyDescriptor(r, k);
            return (lDescriptor.enumerable === rDescriptor.enumerable &&
                (!isCopy ||
                    (lDescriptor.writable === rDescriptor.writable &&
                        lDescriptor.configurable === rDescriptor.configurable)) &&
                "value" in lDescriptor === "value" in rDescriptor &&
                (!("value" in lDescriptor) ||
                    alike(lDescriptor.value, rDescriptor.value)));
        }));
};
