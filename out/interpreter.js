import { $ark, arkKind, hasArkKind, isNode, mergeConfigs, silentCtx, ToJsonSchema, encodeWithoutCodecsMessage, projectWithoutGraphMessage } from "arktype/schema";
import { dropsReportKeys, hasDomain, ParseError, readsOnlyData, returnsReports, testsOrRejects, throwParseError } from "arktype/util";
import { configure } from "arktype";
import { InternalTypedFn } from "arktype/internal/fn.ts";
import { InternalChainedMatchParser } from "arktype/internal/match.ts";
import { patternAlgebra } from "arktype/internal/patternAlgebra.ts";
import { holeNamePattern, keyOf } from "arktype/internal/standalone.ts";
import { globalsByName, intrinsics, conversionProblem, isArkValue, isPlainContainer, methodsByReceiverKind, pureBuiltins, pureConstructors } from "./builtins.js";
import { recordDroppedNarrows } from "./droppedNarrow.js";
import { DynamicValue } from "./dynamic.js";
import { declaredNameOf, holeNameOf, namedPlacesOf } from "./holeNames.js";
import { bindingOfFunction, contains, enclosingFunctionOf, genericMembers, importsValues, isCallableBeforeBody, isOnlyType, isTypeOnlyMember, isSetLast, isIntrospectedProperty, isValidatorMember, memberNameOf, nodeMembers, scopeMembers, heldAs, isFunctionNode, readsBindingOf, runtimeMembers, unstableArkMembers, staticBodyOf, staticConstsOf, unstaticStatementOf, validatorMembers } from "./graph.js";
import { isTransparent, passesWithoutCtx, proveFunction as proveFunctionWithSets, runtimeParamsOf } from "./proofs.js";
const proveFunction = (fn, node, isStandalone) => proveFunctionWithSets(fn, node, isStandalone, {
    readsOnlyData,
    returnsReports,
    testsOrRejects,
    dropsReportKeys
});
import { isOwnEnumSeed, transpiledEnumOf, unwrapChain, operatorOf, unwrapExpression, walk } from "./scope.js";
const createStandIn = (kind, module, node, init) => ({
    kind,
    module,
    node,
    closure: undefined,
    dynamic: undefined,
    arity: undefined,
    effect: undefined,
    call: undefined,
    indirectCall: undefined,
    ...init
});
const activeInterpreters = [];
// created at module scope so V8's shared function context never retains an
// Interpreter, StandIn, or SourceModule when arktype caches a stand-in proxy
const createArrowTarget = () => () => { };
const createClassTarget = (base) => typeof base === "function" ?
    class extends base {
    }
    : class {
    };
// Look up the stand-in on the active Interpreter stack without storing a
// strong or WeakRef back-pointer on the proxy itself (even constructing a
// WeakRef pins its target in V8's KeptObjects until the end of the JS job).
// Walking the stack handles a shared configuration writer created by a prior
// Interpreter running while a replacement Interpreter evaluates its own site.
const resolveStandIn = (proxy) => {
    for (let i = activeInterpreters.length - 1; i >= 0; i--) {
        const active = activeInterpreters[i];
        const standIn = active.standIns.get(proxy);
        if (standIn)
            return [active, standIn];
    }
    return undefined;
};
const requireStandIn = (proxy) => {
    const resolved = resolveStandIn(proxy);
    if (resolved)
        return resolved;
    throw new Error("Stand-in accessed outside an active interpreter");
};
export const hookCallReason = "calls a hook, whose result is known only as a component renders";
export const isCall = (reached) => "standIn" in reached;
export const isDefaultCheck = (reached) => Array.isArray(reached) && reached.length === 3;
export const createSiteState = (node, module, { readsLiterals = false } = {}) => ({
    node,
    module,
    trace: emptyTrace(),
    readsByValue: new Map(),
    calls: [],
    unavailableReads: [],
    holes: [],
    interpreted: new Set(),
    requests: [],
    arktypeArguments: [],
    reached: [],
    roots: [],
    droppedNarrows: [],
    introspection: undefined,
    value: undefined,
    error: undefined,
    isEvaluated: false,
    readsLiterals
});
const lookupOf = (root, value, declaration) => ({
    value,
    read: { root, path: [], value },
    declaration
});
const exportRootOf = (target, importer) => ({
    kind: "export",
    file: target.module.id,
    name: target.name ?? "default",
    importer
});
export class ModuleNamespace {
    module;
    constructor(module) {
        this.module = module;
    }
}
const shortCircuit = { shortCircuit: true };
const maxDepth = 64;
const unstableArkProblem = "is derived from registry names or node ids, which are not stable";
const printedNameProblem = (label) => `prints the name of ${label}, which the build knows only by a placeholder`;
const receivedNameProblem = (label) => `receives the name of ${label}, which the build knows only by a placeholder`;
const outsideContentProblem = "is not a documented member its content alone decides, so it can depend on registry names or node ids";
// e.g. `T.json` at its own site, folded unless it prints a registry name
const isIntrospectionRead = (object, key, node, site) => hasArkKind(object, "root") &&
    !!site &&
    (isIntrospectedProperty(key) ?
        site.node === node
        : (key === "toJSON" || key === "toJsonSchema") &&
            site.node.type === "CallExpression" &&
            unwrapChain(site.node.callee) === node);
// e.g. `in` off a Type, or any member of a Scope or Generic
const lacksMember = (object, key) => hasArkKind(object, "root") ?
    !(key in validatorMembers)
    : hasArkKind(object, "scope") || hasArkKind(object, "generic");
// an alias's reference is the node id of what it resolves to
const holdsNodeId = (node, key) => node.is("alias") && (key === "reference" || key === "inner");
export class Interpreter {
    graph;
    opts;
    sitesByNode = new Map();
    standIns = new WeakMap();
    methodsByValue = new WeakMap();
    // the site whose own call into arktype threw each ParseError
    parseErrorSites = new WeakMap();
    // deferred default checks by the node whose creation ran them
    checksByOwner = new Map();
    // what computing each cache entry reached, by cache and key
    reachedByEntry = new WeakMap();
    aliasesByScope = new WeakMap();
    definitionsByScope = new WeakMap();
    sourcesBySymbol = new Map();
    // values reused by every evaluation of the expression creating them
    standInsByNode = new Map();
    namedPlaces = new WeakMap();
    symbolsByNode = new Map();
    configurationsByNode = new Map();
    valuesByBinding = new Map();
    valuesByNode = new Map();
    spreadsByObject = new WeakMap();
    stringPropsByObject = new WeakMap();
    // unknown values a declaration computes at runtime however a site uses them
    declaredDynamics = new WeakSet();
    dynamicFree = new WeakSet();
    opaqueByDynamic = new WeakMap();
    validators = new WeakSet();
    // what arktype created, whose members a call reads, and the ctx it passes a
    // narrow proven to return only what it reports, deciding a unit by it
    arkObjects = new WeakSet([silentCtx]);
    opaqueStandInsByValue = new WeakMap();
    // each site evaluated to the value, whose module may refuse it
    sitesByValue = new WeakMap();
    admitted = new WeakSet();
    standInsByName = new Map();
    // whether arktype made the innermost native call, and whether any
    activeCall;
    // the trace of stand-ins arktype calls outside a site
    looseTrace;
    // where a default is being run through what checks it, to tell if it passes
    defaultCtx;
    registerSites;
    // whether arktype/codecs or arktype/graph has installed encoding where a module runs,
    // as the build's own import of it installs it for every program
    importsCodecs;
    // whether arktype/graph has installed projection where a module runs
    importsGraph;
    // whether arktype/patterns has installed pattern reduction where a module runs
    importsPatterns;
    constructor(graph, opts = {}, registerSites, importsCodecs, importsGraph, importsPatterns) {
        this.graph = graph;
        this.opts = opts;
        this.registerSites = registerSites;
        this.importsCodecs = importsCodecs;
        this.importsGraph = importsGraph;
        this.importsPatterns = importsPatterns;
    }
    holesIn(value, holes = new Set(), seen = new Set()) {
        if (seen.has(value))
            return holes;
        seen.add(value);
        if (typeof value === "symbol" ||
            (hasDomain(value, "object") && this.standIns.has(value)))
            holes.add(value);
        else if (hasArkKind(value, "root")) {
            for (const hole of keyOf(value)[1]) {
                if (typeof hole === "symbol" || this.standIns.has(hole))
                    holes.add(hole);
            }
        }
        else {
            // arktype's own scope holds no hole, and resolving its keywords
            // through its aliases would print what references them as aliases
            const held = hasArkKind(value, "module") ? Object.values(value)
                : hasArkKind(value, "scope") ?
                    value.isBuiltin ?
                        []
                        : Object.values(value.aliases)
                    : hasArkKind(value, "generic") ?
                        [value.paramDefs, value.bodyDef, value.$]
                        : isPlainContainer(value) ?
                            Reflect.ownKeys(value).flatMap(k => [k, Reflect.get(value, k)])
                            : [];
            for (const child of held)
                this.holesIn(child, holes, seen);
        }
        return holes;
    }
    sourceOf(hole) {
        if (typeof hole === "symbol")
            return this.sourcesBySymbol.get(hole);
        const standIn = hasDomain(hole, "object") && this.standIns.get(hole);
        return standIn ? [standIn.node, standIn.module] : undefined;
    }
    withActive(run) {
        activeInterpreters.push(this);
        try {
            return run();
        }
        finally {
            activeInterpreters.pop();
        }
    }
    evaluateSite(site) {
        if (site.isEvaluated)
            return site;
        site.isEvaluated = true;
        const ctx = {
            module: site.module,
            env: undefined,
            trace: site.trace,
            site,
            origin: { module: site.module, node: site.node },
            depth: 0
        };
        this.withActive(() => {
            try {
                const value = this.evaluateNode(site.node, ctx);
                // a site inside an optional chain ends where the chain does
                site.value = value === shortCircuit ? undefined : value;
            }
            catch (e) {
                site.error = this.thrown(e, site.node, ctx);
            }
        });
        if (hasDomain(site.value, "object")) {
            const sites = this.sitesByValue.get(site.value);
            if (sites)
                sites.push(site);
            else
                this.sitesByValue.set(site.value, [site]);
        }
        return site;
    }
    // whether arktype called it while a site defined the value
    calledDefining(value, standIn) {
        return this.sitesDefining(value).some(site => site.reached.some(reached => isCall(reached) && reached.standIn === standIn));
    }
    sitesDefining(value) {
        return (hasDomain(value, "object") && this.sitesByValue.get(value)) || [];
    }
    evaluate(node, ctx) {
        const site = ctx.env ? undefined : this.sitesByNode.get(node);
        // a definition nested in the site is part of it
        if (site &&
            site !== ctx.site &&
            !(ctx.site?.module === site.module && contains(ctx.site.node, node))) {
            this.evaluateSite(site);
            mergeTrace(ctx.trace, site.trace);
            if (site.error !== undefined)
                throw site.error;
            return site.value;
        }
        let value = this.evaluateNode(node, ctx);
        if (typeof value === "symbol" && !this.sourcesBySymbol.has(value)) {
            const evaluated = !ctx.env && this.symbolsByNode.get(node);
            if (evaluated)
                value = evaluated;
            else {
                this.sourcesBySymbol.set(value, [node, ctx.module]);
                if (!ctx.env)
                    this.symbolsByNode.set(node, value);
            }
        }
        this.recordRead(node, value, ctx);
        return value;
    }
    recordRead(node, value, ctx) {
        if (!ctx.site ||
            ctx.module !== ctx.site.module ||
            !contains(ctx.site.node, node) ||
            !(typeof value === "symbol" ||
                value instanceof DynamicValue ||
                (hasDomain(value, "object") && this.standIns.has(value)) ||
                // a Type, Module, Scope or Generic the site reads, received by its factory
                (isReference(node) &&
                    (hasArkKind(value, "root") ||
                        hasArkKind(value, "scope") ||
                        hasArkKind(value, "generic") ||
                        // e.g. `M` but not `M.a`, whose Type is received instead
                        (hasArkKind(value, "module") && !isMemberObject(node))))) ||
            !this.isPassable(node, ctx.site))
            return;
        // an expression is evaluated after those it contains, so it replaces them
        const reads = (ctx.site.readsByValue.get(value) ?? []).filter(read => !contains(node, read));
        if (!reads.some(read => contains(read, node)))
            reads.push(node);
        ctx.site.readsByValue.set(value, reads);
    }
    // a factory receives a read as its text, which must evaluate alike there
    isPassable(node, site) {
        if (site.unavailableReads.some(read => contains(node, read)) ||
            readsBindingOf(site.node, node, site.module))
            return false;
        let readsOuterThis = false;
        walk(node, child => {
            if (child.type === "ThisExpression") {
                let owner = child;
                while (owner !== node && !bindsThis(owner))
                    owner = owner.parent;
                if (!bindsThis(owner))
                    readsOuterThis = true;
            }
            return !readsOuterThis;
        });
        return !readsOuterThis;
    }
    evaluateNode(node, ctx) {
        if (isTransparent(node))
            return this.evaluate(node.expression, ctx);
        switch (node.type) {
            case "Literal":
                return ("regex" in node ? new RegExp(node.regex.pattern, node.regex.flags)
                    : "bigint" in node ? BigInt(node.bigint)
                        : node.value);
            case "TemplateLiteral":
                return this.evaluateTemplate(node, ctx);
            case "Identifier":
            case "MemberExpression":
                return this.consume(this.evaluateReference(node, ctx), ctx);
            case "ChainExpression": {
                const value = this.evaluate(node.expression, ctx);
                return value === shortCircuit ? undefined : value;
            }
            case "ArrayExpression": {
                const result = [];
                for (const element of node.elements) {
                    if (!element)
                        result.length++;
                    else if (element.type !== "SpreadElement") {
                        const value = this.evaluate(element, ctx);
                        if (isDynamic(value) && !value.isOpaque)
                            return value;
                        result.push(value);
                    }
                    else {
                        const items = this.spreadItemsOf(element, ctx);
                        if (isDynamic(items))
                            return items;
                        result.push(...items);
                    }
                }
                return result;
            }
            case "ObjectExpression":
                return this.evaluateObject(node, ctx);
            case "UnaryExpression":
                return this.evaluateUnary(node, ctx);
            case "BinaryExpression":
                return this.evaluateBinary(node, ctx);
            case "LogicalExpression": {
                const left = this.evaluate(node.left, ctx);
                if (isDynamic(left))
                    return left;
                const dynamic = findDynamic(left);
                if (dynamic)
                    return dynamic.asOperand();
                const isLeft = node.operator === "&&" ? !left
                    : node.operator === "||" ? !!left
                        : left !== null && left !== undefined;
                return isLeft ? left : this.evaluate(node.right, ctx);
            }
            case "ConditionalExpression": {
                const test = this.evaluate(node.test, ctx);
                const dynamic = findDynamic(test);
                if (dynamic)
                    return dynamic.asOperand();
                return this.evaluate(test ? node.consequent : node.alternate, ctx);
            }
            case "SequenceExpression": {
                let value;
                for (const expression of node.expressions) {
                    value = this.evaluate(expression, ctx);
                    const dynamic = findDynamic(value);
                    if (dynamic)
                        return dynamic.asOperand();
                }
                return value;
            }
            case "CallExpression":
                return this.evaluateCall(node, ctx);
            case "NewExpression":
                return this.evaluateNew(node, ctx);
            case "ArrowFunctionExpression":
            case "FunctionExpression":
                return this.functionStandIn({
                    node,
                    module: ctx.module,
                    env: ctx.env,
                    name: inferredNameOf(node)
                }, node);
            case "ClassExpression":
                return this.classStandIn(node, ctx);
        }
        return new DynamicValue(ctx.module, node, `${unsupportedDescriptions[node.type] ?? `\`${ctx.module.snippetOf(node)}\``} is not in the static subset`);
    }
    spreadItemsOf(spread, ctx) {
        const value = this.evaluate(spread.argument, ctx);
        if (isDynamic(value))
            return value;
        return Array.isArray(value) || typeof value === "string" ?
            [...value]
            : this.reject(spread, ctx, "spreads a value other than an array or string");
    }
    evaluateTemplate(node, ctx) {
        let result = node.quasis[0].value.cooked;
        for (let i = 0; i < node.expressions.length; i++) {
            const value = this.evaluate(node.expressions[i], ctx);
            if (isDynamic(value))
                return value.asOperand();
            if (hasDomain(value, "object"))
                return this.coercion(node.expressions[i], ctx);
            if (typeof value === "symbol") {
                return this.reject(node.expressions[i], ctx, "converts a symbol to a string, which throws");
            }
            result += String(value) + node.quasis[i + 1].value.cooked;
        }
        return result;
    }
    evaluateObject(node, ctx) {
        const result = {};
        for (const property of node.properties) {
            if (property.type === "SpreadElement") {
                const spread = this.evaluate(property.argument, ctx);
                if (isDynamic(spread))
                    return spread;
                if (spread !== null &&
                    spread !== undefined &&
                    typeof spread !== "string" &&
                    !isPlainContainer(spread) &&
                    !hasArkKind(spread, "module")) {
                    return this.reject(property, ctx, "spreads a value other than an object literal or Module");
                }
                const copy = this.admit({ ...spread }, property, ctx);
                if (isDynamic(copy))
                    return copy;
                for (const k of Reflect.ownKeys(copy)) {
                    const problem = this.overwriteProblem(result, k, property, ctx);
                    if (problem)
                        return problem;
                    defineData(result, k, Reflect.get(copy, k));
                }
                if (hasDomain(spread, "object")) {
                    const inherited = this.spreadsByObject.get(spread);
                    if (inherited)
                        this.spreadsByObject.set(result, inherited);
                    const inheritedStrings = this.stringPropsByObject.get(spread);
                    if (inheritedStrings) {
                        let target = this.stringPropsByObject.get(result);
                        if (!target) {
                            target = new Map();
                            this.stringPropsByObject.set(result, target);
                        }
                        for (const [k, source] of inheritedStrings)
                            target.set(k, source);
                    }
                }
                continue;
            }
            if (property.kind !== "init") {
                return this.reject(property, ctx, "is an accessor, which runs code when arktype reads the definition");
            }
            const key = property.computed ? this.evaluate(property.key, ctx)
                : property.key.type === "Identifier" ? property.key.name
                    : String(property.key.value);
            if (isDynamic(key))
                return key;
            if (hasDomain(key, "object"))
                return this.coercion(property.key, ctx);
            if (key === "__proto__" &&
                !property.computed &&
                !property.shorthand &&
                !property.method) {
                return new DynamicValue(ctx.module, property, "a `__proto__` key changes the object's prototype");
            }
            const problem = this.overwriteProblem(result, key, property, ctx);
            if (problem)
                return problem;
            const value = this.evaluate(property.value, ctx);
            if (isDynamic(value) && !value.isOpaque)
                return value;
            if (key === "...") {
                this.spreadsByObject.set(result, {
                    property,
                    valueNode: property.value,
                    module: ctx.module
                });
            }
            if ((typeof value === "string" && value.includes("<")) ||
                Array.isArray(value)) {
                let target = this.stringPropsByObject.get(result);
                if (!target) {
                    target = new Map();
                    this.stringPropsByObject.set(result, target);
                }
                target.set(key, {
                    property,
                    valueNode: property.value,
                    module: ctx.module
                });
            }
            defineData(result, key, value);
        }
        return result;
    }
    // a site dropping an unknown value would drop its computation too
    overwriteProblem(result, key, node, ctx) {
        if (!ctx.site)
            return;
        const dynamic = findDynamic(result[key], dynamic => !this.declaredDynamics.has(dynamic));
        return (dynamic &&
            this.reject(node, ctx, "overwrites a value the build does not know", dynamic.asOperand()));
    }
    evaluateUnary(node, ctx) {
        if (node.operator === "delete") {
            return new DynamicValue(ctx.module, node, "`delete` is not in the static subset");
        }
        const argument = this.evaluate(node.argument, ctx);
        const dynamic = findDynamic(argument);
        if (dynamic)
            return dynamic.asOperand();
        switch (node.operator) {
            case "typeof":
                return typeof argument;
            case "void":
                return undefined;
            case "!":
                return !argument;
        }
        if (hasDomain(argument, "object"))
            return this.coercion(node, ctx);
        try {
            return unaryOperators[node.operator](argument);
        }
        catch (e) {
            throw this.thrown(e, node, ctx);
        }
    }
    evaluateBinary(node, ctx) {
        if (node.left.type === "PrivateIdentifier") {
            return new DynamicValue(ctx.module, node, "a private `in` check is not in the static subset");
        }
        const left = this.evaluate(node.left, ctx);
        const right = this.evaluate(node.right, ctx);
        const dynamic = findDynamic(left) ?? findDynamic(right);
        if (dynamic)
            return dynamic.asOperand();
        switch (node.operator) {
            case "===":
            case "!==":
                return node.operator === "===" ? left === right : left !== right;
            case "instanceof":
                return new DynamicValue(ctx.module, node, "`instanceof` is not in the static subset");
            case "in":
                if (!isPlainContainer(right)) {
                    return this.reject(node, ctx, "checks a key of a value other than an object literal");
                }
                if (hasDomain(left, "object"))
                    return this.coercion(node.left, ctx);
                return left in right;
        }
        if (hasDomain(left, "object") || hasDomain(right, "object"))
            return this.coercion(node, ctx);
        let result;
        try {
            result = binaryOperators[node.operator](left, right);
        }
        catch (e) {
            throw this.thrown(e, node, ctx);
        }
        // bigint exponentiation is exact (TypeError on a mixed pair was thrown above)
        return (node.operator === "**" &&
            typeof left !== "bigint" &&
            !(Number.isInteger(left) &&
                Number.isInteger(right) &&
                Number.isSafeInteger(result))) ?
            this.reject(node, ctx, "is approximated by each engine unless its operands are integers with a safe integer result")
            : result;
    }
    reject(node, ctx, problem, cause, code) {
        return new DynamicValue(ctx.module, node, `\`${ctx.module.snippetOf(node)}\` ${problem}`, cause, code);
    }
    coercion(node, ctx) {
        return this.reject(node, ctx, conversionProblem);
    }
    evaluateReference(node, ctx) {
        node = unwrapExpression(node);
        if (node.type === "Identifier")
            return this.readIdentifier(node, ctx);
        if (node.type !== "MemberExpression")
            return { value: this.evaluate(node, ctx) };
        const base = this.evaluateReference(node.object, ctx);
        if (base.value === shortCircuit || isDynamic(base.value))
            return base;
        if (base.declaration)
            ctx.trace.declared.push([base.value, base.declaration]);
        // e.g. `$` in `$.type.or("a", "b")`
        if (hasArkKind(base.value, "root") ||
            hasArkKind(base.value, "scope") ||
            hasArkKind(base.value, "generic"))
            this.recordRead(node.object, base.value, ctx);
        const dynamic = findDynamic(base.value);
        if (dynamic)
            return { value: dynamic.asOperand() };
        if (node.optional && (base.value === null || base.value === undefined))
            return { value: shortCircuit };
        const key = this.keyOf(node, ctx);
        if (isDynamic(key))
            return { value: key };
        const value = this.readMember(base.value, key, node, ctx);
        // a Module's Types are declared with it, though only it compares
        const declaration = base.declaration && hasArkKind(base.value, "module") ?
            { ...base.declaration, compares: false }
            : undefined;
        if (!base.read)
            return { value, declaration };
        // a read stops at a Type whose validator lacks the member
        if (base.read.value !== base.value ||
            (lacksMember(base.value, key) &&
                ((hasArkKind(base.value, "root") && isTypeOnlyMember(key)) ||
                    this.isReadThrough(ctx.site))))
            return { value, read: base.read, declaration };
        return {
            value,
            read: { root: base.read.root, path: [...base.read.path, key], value },
            declaration
        };
    }
    // e.g. `T.in.json`, but not a bare `T.internal`
    isReadThrough(site) {
        if (!site)
            return false;
        const { node, module } = site;
        const callee = node.type === "CallExpression" && unwrapChain(node.callee);
        const [operand, parent] = operatorOf(node);
        return ((node.type === "MemberExpression" ?
            isIntrospectedProperty(memberNameOf(node))
            : callee &&
                callee.type === "MemberExpression" &&
                (memberNameOf(callee) === "toJSON" ||
                    memberNameOf(callee) === "toJsonSchema")) ||
            isOnlyType(this.graph.kindOf(node, module)) ||
            (parent?.type === "MemberExpression" &&
                parent.object === operand &&
                isValidatorMember(memberNameOf(parent))));
    }
    keyOf(node, ctx) {
        if (!node.computed)
            return node.property.name;
        const key = this.evaluate(node.property, ctx);
        if (isDynamic(key))
            return key;
        return hasDomain(key, "object") ?
            this.coercion(node.property, ctx)
            : key;
    }
    consume(lookup, ctx) {
        const { value, read, declaration } = lookup;
        if (declaration)
            ctx.trace.declared.push([value, declaration]);
        if (!read || isDynamic(value))
            return value;
        // a declared function is read from a binding only where it may be unset
        if (!(hasDomain(value, "object") && this.standIns.has(value)) ||
            (read.root.kind === "binding" && !read.path.length))
            ctx.trace.reads.push(read);
        else if (read.root.kind === "export" && !read.path.length)
            ctx.trace.exportedFunctions.push(read);
        return value;
    }
    readIdentifier(node, ctx) {
        const binding = ctx.module.scopes.byId.get(node)?.binding;
        if (!binding) {
            return node.name in globalsByName ?
                { value: globalsByName[node.name] }
                : {
                    value: new DynamicValue(ctx.module, node, `\`${node.name}\` is a global the build does not read`)
                };
        }
        for (let env = ctx.env; env; env = env.parent) {
            if (env.valuesByBinding.has(binding)) {
                env.read.add(binding);
                return { value: env.valuesByBinding.get(binding) };
            }
        }
        return this.readBinding(binding, node, ctx);
    }
    readBinding(binding, node, ctx) {
        const module = ctx.module;
        if (binding.kind === "param") {
            const fn = binding.declaration;
            return {
                value: new DynamicValue(module, node, `\`${binding.name}\` is a parameter of ${inferredNameOf(fn) || "a function"} (${module.positionOf(binding.id)})${callersOf(fn, module)}; its value is known only at runtime`, undefined, "parameter")
            };
        }
        if (binding.kind === "import")
            return this.readImport(binding, node, ctx);
        const problem = staticProblemOf(binding, module);
        if (problem) {
            return {
                value: new DynamicValue(module, node, `\`${binding.name}\` ${problem}`)
            };
        }
        const isForeign = !!ctx.origin && ctx.origin.module !== module;
        // e.g. through a function another module calls
        const readAt = isForeign ? node
            : ctx.origin && contains(binding.scope.node, ctx.origin.node) ?
                ctx.origin.node
                : undefined;
        const isReadFirst = !!readAt &&
            binding.kind !== "function" &&
            readsFirst(readAt, binding, module);
        const result = this.bindingValue(binding, module);
        if (result.error !== undefined)
            throw result.error;
        const unreadable = this.unreadableBindingOf(binding, node, module, result.value, isReadFirst);
        if (unreadable)
            return { value: unreadable };
        const depth = changeableDepthOf(result.value);
        const written = depth > 0 &&
            (this.writtenBefore(binding, module, readAt ?? node, depth, ctx) ??
                this.writtenThroughThis(`\`${binding.name}\``, result.value, depth, ctx));
        if (written)
            return { value: new DynamicValue(module, node, written) };
        if (depth > 0)
            addHolder(ctx.trace, module, binding, depth);
        let isReceived = isChangeable(result.value);
        if (!isArkValue(result.value) || readsAgain(result.value))
            mergeTrace(ctx.trace, result.trace);
        else {
            // arktype values are immutable, so their reads hold at the site
            for (const read of result.trace.reads)
                if (isArkValue(read.value))
                    ctx.trace.reads.push(read);
            addHoldersOf(ctx.trace, result.trace);
            // unless the declaration compares what the program holds
            isReceived = !!result.declaration?.compares;
        }
        // a binding read before it's set is received, so its factory throws alike
        const isChecked = isReadFirst &&
            binding.scope.node === module.program &&
            (isForeign || isSetLast(binding));
        if (isChecked) {
            const reader = enclosingFunctionOf(node);
            ctx.trace.readFirst.push([
                binding,
                module,
                reader ? inferredNameOf(reader) || module.snippetOf(reader) : ""
            ]);
        }
        return isReceived || (isReadFirst && !isChecked) ?
            lookupOf({ kind: "binding", module, binding }, result.value, result.declaration)
            : { value: result.value, declaration: result.declaration };
    }
    // why a binding's value can't be read at the site: an unset var, a match
    // parser read in more than one place, or a value the build couldn't evaluate
    unreadableBindingOf(binding, node, module, value, isReadFirst) {
        // `V ?? x` reads an unset `var` without throwing
        if (isReadFirst &&
            binding.kind === "var" &&
            !(isArkValue(value) && throwsUnset(node))) {
            return new DynamicValue(module, node, `\`${binding.name}\` can be read before its declaration (${module.positionOf(binding.id)})`);
        }
        if (value instanceof InternalChainedMatchParser &&
            (binding.references.length > 1 || binding.exportNames.length)) {
            return new DynamicValue(module, node, `\`${binding.name}\` is a match parser, which each \`.case\` mutates, and is read in more than one place`);
        }
        if (isDynamic(value)) {
            const declaration = binding.declaration;
            const init = declaration.type === "VariableDeclarator" ? declaration.init : null;
            return new DynamicValue(module, node, `\`${binding.name}\` is ${init ? `\`${module.snippetOf(init)}\`` : "declared"} (${module.positionOf(binding.id)})`, value);
        }
    }
    valueOfBinding(binding, module) {
        return this.withActive(() => {
            if (binding.kind !== "import")
                return this.bindingValue(binding, module).value;
            const target = this.graph.importOf(binding, module);
            return (target.kind === "binding" ?
                this.bindingValue(target.binding, target.module).value
                : target.kind === "expression" ? this.exportValue(target).value
                    : target.kind === "arktype" ? target.value
                        : undefined);
        });
    }
    readImport(binding, node, ctx) {
        const target = this.graph.importOf(binding, ctx.module);
        switch (target.kind) {
            case "arktype":
                return { value: target.value };
            case "arktypeNamespace":
                this.arkObjects.add(target.value);
                return { value: target.value };
            case "namespace":
                return { value: new ModuleNamespace(target.module) };
            case "unresolved":
                return {
                    value: new DynamicValue(ctx.module, node, `\`${binding.name}\` is an import the build cannot follow`, new DynamicValue(ctx.module, node, target.message))
                };
            case "package":
                return {
                    value: new DynamicValue(ctx.module, node, target.message, undefined, "opaque")
                };
            case "json":
                return lookupOf({ kind: "export", file: target.id, name: target.name ?? "default" }, target.value);
        }
        const result = this.exportValue(target);
        if (result.error !== undefined)
            throw result.error;
        const depth = changeableDepthOf(result.value);
        const exported = depth > 0 &&
            ((target.kind === "binding" &&
                this.writtenIn(target.binding, target.module, depth, ctx)) ||
                this.writtenThroughThis(exportLabelOf(target), result.value, depth, ctx));
        const dynamic = isDynamic(result.value) ?
            result.value
            : exported &&
                new DynamicValue(target.module, target.kind === "binding" ? target.binding.id : target.node, exported);
        if (dynamic) {
            return {
                value: new DynamicValue(ctx.module, node, `\`${binding.name}\` is imported from ${target.module.path}`, dynamic)
            };
        }
        const written = depth > 0 &&
            this.writtenBefore(binding, ctx.module, ctx.origin?.module === ctx.module ? ctx.origin.node : node, depth, ctx);
        if (written)
            return { value: new DynamicValue(ctx.module, node, written) };
        if (depth > 0)
            addHolder(ctx.trace, ...holderOf(target), depth);
        if (readsAgain(result.value))
            mergeTrace(ctx.trace, result.trace);
        else
            addHoldersOf(ctx.trace, result.trace);
        const declaration = binding.declaration.parent;
        const isDirect = declaration?.type === "ImportDeclaration" &&
            this.graph.resolve(declaration.source.value, ctx.module) === target.module;
        return lookupOf(exportRootOf(target, isDirect ? ctx.module : undefined), result.value, result.declaration);
    }
    // an export is static only if its own module could not change it
    exportValue(target) {
        return this.withActive(() => {
            if (target.kind === "expression")
                return this.nodeValue(target.node, target.module);
            const problem = staticProblemOf(target.binding, target.module);
            return problem ?
                {
                    value: new DynamicValue(target.module, target.binding.id, `\`${target.binding.name}\` ${problem}`),
                    trace: emptyTrace()
                }
                : this.bindingValue(target.binding, target.module);
        });
    }
    // e.g. `shape[f] = "string"` before `type(shape)`; a write inside the read is evaluated with it
    writtenBefore(binding, module, readAt, depth, ctx) {
        if (ctx.site?.readsLiterals)
            return;
        const scope = binding.scope.node;
        const isReadOnce = runsOnceIn(readAt, scope);
        const write = this.graph
            .mayWritesOf(binding, module, heldAs(depth))
            .find(write => !isReadOnce || runPointOf(write, scope, module) < readAt.start);
        return write && this.writtenProblemOf(binding, write, module);
    }
    // an export its module writes, which it has by the time an importer reads it
    writtenIn(binding, module, depth, ctx) {
        if (ctx.site?.readsLiterals)
            return;
        const [write] = this.graph.mayWritesOf(binding, module, heldAs(depth));
        return write && this.writtenProblemOf(binding, write, module);
    }
    // what a binding, or an export's expression, evaluated to, once it has
    evaluatedOf(key) {
        const result = "type" in key ? this.valuesByNode.get(key) : this.valuesByBinding.get(key);
        return result === "evaluating" ? undefined : result;
    }
    // e.g. `swap() { this.t = T }` held by the value read, which the program
    // may call wherever it reads the value
    writtenThroughThis(label, value, depth, ctx) {
        if (ctx.site?.readsLiterals)
            return;
        for (const [fn, module] of this.methodsOf(value)) {
            const [write] = this.graph.mayWritesThroughThis(fn, module, heldAs(depth));
            if (write)
                return `${label} holds a method that ${this.graph.isEscape(write) ? "passes `this` to code the build doesn't follow" : "writes `this`"} at ${module.positionOf(write)}, so its value at the site is not known`;
        }
    }
    // each function other than an arrow a value holds, whose `this` is what
    // holds it when the program calls it as a method
    methodsOf(value) {
        let result = this.methodsByValue.get(value);
        if (result)
            return result;
        this.methodsByValue.set(value, (result = []));
        const seen = new Set();
        const visit = (value) => {
            if (!isPlainContainer(value) || seen.has(value))
                return;
            seen.add(value);
            for (const k of Reflect.ownKeys(value)) {
                const descriptor = Reflect.getOwnPropertyDescriptor(value, k);
                for (const held of [descriptor.value, descriptor.get, descriptor.set]) {
                    const closure = hasDomain(held, "object") ?
                        this.standIns.get(held)?.closure
                        : undefined;
                    if (!closure)
                        visit(held);
                    else if (closure.node.type !== "ArrowFunctionExpression")
                        result.push([closure.node, closure.module]);
                }
            }
        };
        visit(value);
        return result;
    }
    writtenProblemOf(binding, write, module) {
        return `\`${binding.name}\` ${this.graph.isEscape(write) ? "reaches code the build doesn't follow" : "is written"} at ${module.positionOf(write)}, so its value at the site is not known`;
    }
    bindingValue(binding, module) {
        const cached = this.valuesByBinding.get(binding);
        if (cached === "evaluating") {
            return {
                value: new DynamicValue(module, binding.id, `\`${binding.name}\` depends on itself`),
                trace: emptyTrace()
            };
        }
        if (cached)
            return cached;
        this.registerSites?.(module);
        this.valuesByBinding.set(binding, "evaluating");
        const declaration = binding.declaration;
        const ctx = rootContext(module, declaration);
        let result;
        try {
            result = {
                value: binding.kind === "function" ?
                    this.functionStandIn({
                        node: declaration,
                        module,
                        env: undefined,
                        name: binding.name
                    }, declaration)
                    : binding.kind === "class" ?
                        this.classStandIn(declaration, ctx)
                        : binding.kind === "enum" ? this.evaluateEnum(binding, ctx)
                            : this.declaredValue(binding, ctx),
                trace: ctx.trace
            };
        }
        catch (e) {
            result = { value: undefined, trace: ctx.trace, error: e };
        }
        this.markDeclared(result, declaration.type === "VariableDeclarator" ? declaration.init : undefined, module);
        this.valuesByBinding.set(binding, result);
        return result;
    }
    markDeclared(result, init, module) {
        const { value, trace } = result;
        findDynamic(value, dynamic => {
            this.declaredDynamics.add(dynamic);
            return false;
        });
        if (!isArkValue(value))
            return;
        const site = init ?
            (this.sitesByNode.get(init) ??
                this.sitesByNode.get(unwrapExpression(init)))
            : undefined;
        result.declaration = this.declarationOf(value, trace, site, module);
    }
    // whether creating the site's value checks it, as declaring it does
    checksAtCreation(site) {
        return (!isArkValue(site.value) ||
            this.declarationOf(site.value, site.trace, site, site.module).checks);
    }
    declarationOf(value, trace, site, module) {
        const compares = trace.reads.some(read => read.root.kind === "binding" || !isArkValue(read.value));
        const declaration = {
            modules: [module],
            compares,
            // a default's check calls the functions it reads at creation
            checks: compares ||
                !!site?.reached.some(isDefaultCheck) ||
                this.checksHolesOf(value, site, module)
        };
        // e.g. an alias, or a Module's Type, which its creation created
        for (const [read, inherited] of trace.declared) {
            if (read !== value && !holdsMember(read, value))
                continue;
            if (read === value)
                declaration.compares ||= inherited.compares;
            declaration.checks ||= inherited.checks;
            for (const declaring of inherited.modules) {
                if (!declaration.modules.includes(declaring))
                    declaration.modules.push(declaring);
            }
        }
        return declaration;
    }
    // each module declaring the value where the trace read it
    modulesDeclaring(value, trace) {
        const result = [];
        for (const [read, declaration] of trace.declared) {
            if (read !== value)
                continue;
            for (const declaring of declaration.modules)
                if (!result.includes(declaring))
                    result.push(declaring);
        }
        return result;
    }
    // modules the graph reads again, whose sites are gone
    forget(modules) {
        for (const [node, state] of this.sitesByNode)
            if (modules.has(state.module))
                this.sitesByNode.delete(node);
        for (const [name, standIn] of this.standInsByName)
            if (modules.has(standIn.module))
                this.standInsByName.delete(name);
        for (const [owner, checks] of this.checksByOwner) {
            const kept = checks.filter(([, module]) => !modules.has(module));
            if (kept.length)
                this.checksByOwner.set(owner, kept);
            else
                this.checksByOwner.delete(owner);
        }
    }
    checksHolesOf(value, site, module) {
        try {
            // with what arktype was passed but doesn't hold
            return [...this.holesIn(value), ...(site?.holes ?? [])].some(hole => this.checksHole(site, hole, module));
        }
        catch (e) {
            // e.g. a Scope configured by a parameter, which the build can't key
            if (e instanceof DynamicValue)
                return true;
            throw e;
        }
    }
    // as the trace read it, where a value whose creation the build didn't see
    // may check anything
    isCheckedAtCreation(value, trace) {
        let isDeclared = false;
        for (const [read, declaration] of trace.declared) {
            if (read !== value)
                continue;
            if (declaration.checks)
                return true;
            isDeclared = true;
        }
        return !isDeclared;
    }
    // unless a site reads it as its module's own or through an unchecked Type
    checksHole(site, hole, module) {
        if (!site)
            return true;
        const reads = site.readsByValue.get(hole);
        if (reads)
            return !reads.every(read => this.isOwnHole(read, hole, module));
        for (const value of site.readsByValue.keys()) {
            if (isArkValue(value) &&
                !this.isCheckedAtCreation(value, site.trace) &&
                this.holesIn(value).has(hole))
                return false;
        }
        return true;
    }
    // one its module creates where the site reads it
    isOwnHole(read, value, module) {
        const node = unwrapExpression(read);
        const binding = module.scopes.byId.get(node)?.binding;
        // as `Symbol.for("tag")` creates it in any module that calls it
        if (typeof value === "symbol") {
            const source = binding ? initOf(binding) : node;
            return !!source && isSymbolCreation(source, module);
        }
        const standIn = hasDomain(value, "object") && this.standIns.get(value);
        if (!standIn || standIn.module !== module || standIn.kind !== "function")
            return false;
        if (node === standIn.node)
            return true;
        return !!binding && isDeclaredAs(binding, standIn.node);
    }
    nodeValue(node, module) {
        let result = this.valuesByNode.get(node);
        if (result)
            return result;
        this.registerSites?.(module);
        const ctx = rootContext(module, node);
        try {
            result = { value: this.evaluate(node, ctx), trace: ctx.trace };
        }
        catch (e) {
            result = { value: undefined, trace: ctx.trace, error: e };
        }
        this.markDeclared(result, node, module);
        this.valuesByNode.set(node, result);
        return result;
    }
    declaredValue(binding, ctx) {
        const declarator = binding.declaration;
        if (declarator.type !== "VariableDeclarator") {
            return new DynamicValue(ctx.module, binding.id, `\`${binding.name}\` is a TypeScript import-equals declaration`);
        }
        if (!declarator.init)
            return undefined;
        if (declarator.id.type === "Identifier")
            return this.evaluate(declarator.init, ctx);
        const init = this.nodeValue(declarator.init, ctx.module);
        if (init.error !== undefined)
            throw init.error;
        mergeTrace(ctx.trace, init.trace);
        const env = createEnvironment(undefined);
        this.destructure(declarator.id, init.value, { ...ctx, env });
        return env.valuesByBinding.get(binding);
    }
    evaluateEnum(binding, ctx) {
        const declaration = binding.declaration;
        const result = {};
        const enumCtx = { ...ctx, env: createEnvironment(ctx.env) };
        // members may refer to the enum by name
        this.valuesByBinding.set(binding, { value: result, trace: ctx.trace });
        let next = 0;
        for (const member of declaration.body.members) {
            const name = member.id.type === "Identifier" ? member.id.name
                : member.id.type === "Literal" ? member.id.value
                    : undefined;
            const value = name === undefined ?
                new DynamicValue(ctx.module, member, "a computed enum member is not in the static subset")
                : member.initializer ? this.evaluate(member.initializer, enumCtx)
                    : next;
            if (typeof value === "number") {
                result[name] = value;
                result[value] = name;
                next = value + 1;
            }
            else if (typeof value === "string") {
                result[name] = value;
                next = new DynamicValue(ctx.module, member, `the enum member after \`${name}\` needs an initializer`);
            }
            else {
                return isDynamic(value) ? value : (new DynamicValue(ctx.module, member, `\`${name}\` is not a number or string`));
            }
            enumCtx.env.valuesByBinding.set(ctx.module.scopes.bindingsById.get(member.id), value);
        }
        return result;
    }
    destructure(pattern, value, ctx) {
        switch (pattern.type) {
            case "Identifier": {
                const binding = ctx.module.scopes.bindingsById.get(pattern);
                if (binding)
                    ctx.env.valuesByBinding.set(binding, value);
                return;
            }
            case "AssignmentPattern":
                return this.destructure(pattern.left, value === undefined ? this.evaluate(pattern.right, ctx) : value, ctx);
            case "TSParameterProperty":
                return this.destructure(pattern.parameter, value, ctx);
            case "ObjectPattern": {
                value = findDynamic(value) ?? value;
                const used = [];
                for (const property of pattern.properties) {
                    if (property.type === "RestElement") {
                        this.destructure(property.argument, isDynamic(value) ? value
                            : isPlainContainer(value) ? restOf(value, used)
                                : this.reject(property, ctx, "copies the rest of a value other than an object literal"), ctx);
                        continue;
                    }
                    let key = property.computed ? this.evaluate(property.key, ctx)
                        : property.key.type === "Identifier" ? property.key.name
                            : String(property.key.value);
                    if (!isDynamic(key) && hasDomain(key, "object"))
                        key = this.coercion(property.key, ctx);
                    used.push(key);
                    this.destructure(property.value, isDynamic(value) ? value
                        : isDynamic(key) ? key
                            : this.readMember(value, key, property, ctx), ctx);
                }
                return;
            }
            case "ArrayPattern": {
                value = findDynamic(value) ?? value;
                const items = Array.isArray(value) || typeof value === "string" ? [...value]
                    : isDynamic(value) ? value
                        : this.reject(pattern, ctx, "destructures a value other than an array or string by position");
                for (let i = 0; i < pattern.elements.length; i++) {
                    const element = pattern.elements[i];
                    if (!element)
                        continue;
                    const isRest = element.type === "RestElement";
                    this.destructure(isRest ? element.argument : element, isDynamic(items) ? items
                        : isRest ? items.slice(i)
                            : items[i], ctx);
                }
            }
        }
    }
    readMember(object, key, node, ctx) {
        if (object instanceof ModuleNamespace)
            return this.readNamespaceMember(object, String(key), node, ctx);
        if (object === null || object === undefined) {
            return this.reject(node, ctx, `reads a property of ${object}, which throws`);
        }
        if (typeof object === "string") {
            return (key === "length" || (typeof key === "string" && /^\d+$/.test(key))) ?
                Reflect.get(Object(object), key)
                : this.notOwnData(node, ctx);
        }
        if (!hasDomain(object, "object"))
            return this.notOwnData(node, ctx);
        if (this.standIns.has(object)) {
            return this.reject(node, ctx, "reads a property of a function the build does not interpret");
        }
        if (intrinsics.has(object)) {
            const descriptor = Reflect.getOwnPropertyDescriptor(object, key);
            return ((descriptor &&
                "value" in descriptor &&
                !hasDomain(descriptor.value, "object")) ||
                pureBuiltins.has(descriptor?.value)) ?
                descriptor.value
                : this.reject(node, ctx, "is not one of the build's pure built-ins");
        }
        if (isPlainContainer(object)) {
            const descriptor = Reflect.getOwnPropertyDescriptor(object, key);
            if (descriptor) {
                if (!("value" in descriptor))
                    return this.notOwnData(node, ctx);
                // e.g. `validate` off `T["~standard"]`, which validates data at runtime
                if (this.validators.has(object) &&
                    typeof descriptor.value === "function")
                    this.validators.add(descriptor.value);
                return descriptor.value;
            }
            return key in object ? this.notOwnData(node, ctx) : undefined;
        }
        if (object instanceof Date || object instanceof RegExp)
            return this.notOwnData(node, ctx);
        return this.readArkMember(object, key, node, ctx);
    }
    // a member of a value arktype created, read as a call into arktype
    readArkMember(object, key, node, ctx) {
        // a member the validator lacks makes the site its own
        if (ctx.site &&
            ctx.module === ctx.site.module &&
            key in object &&
            lacksMember(object, key))
            ctx.site.unavailableReads.push(node);
        const members = isNode(object) ? nodeMembers
            : hasArkKind(object, "scope") ? scopeMembers
                : hasArkKind(object, "generic") ? genericMembers
                    : undefined;
        const isIntrospected = isIntrospectionRead(object, key, node, ctx.site);
        if (isIntrospected) {
            ctx.site.introspection = {
                member: key,
                type: object
            };
        }
        else if (members) {
            // other members can depend on the order arktype created things
            if (typeof key !== "string" ||
                (isNode(object) && holdsNodeId(object, key)) ||
                !(key in members ||
                    (isNode(object) &&
                        Object.prototype.hasOwnProperty.call(object.inner, key))))
                return this.reject(node, ctx, outsideContentProblem);
        }
        else if (typeof key === "string" &&
            key in unstableArkMembers &&
            !hasArkKind(object, "module"))
            return this.reject(node, ctx, unstableArkProblem);
        // a getter is a call into arktype, which can throw a ParseError
        ctx.site?.arktypeArguments.push(object);
        let read;
        try {
            read =
                key === "encode" && !this.encodes(object, ctx) ?
                    throwParseError(encodeWithoutCodecsMessage)
                    : key === "project" && !this.projects(object, ctx) ?
                        throwParseError(projectWithoutGraphMessage)
                        : Reflect.get(object, key);
        }
        catch (e) {
            this.claimParseError(e, ctx);
            throw e;
        }
        // prints the names of the functions its factory receives
        const value = isIntrospected && key !== "json" ? read : this.admit(read, node, ctx);
        if (isDynamic(value))
            return value;
        if (typeof key === "string" &&
            key in runtimeMembers &&
            hasDomain(value, "object"))
            this.validators.add(value);
        if (key === "vertices" &&
            hasDomain(value, "object") &&
            hasArkKind(object, "root"))
            this.arkObjects.add(value);
        const opaque = this.opaqueStandInsByValue.get(object);
        if (opaque && isArkValue(value))
            this.opaqueStandInsByValue.set(value, opaque);
        return intrinsics.has(value) ? this.notOwnData(node, ctx) : value;
    }
    readNamespaceMember(namespace, name, node, ctx) {
        const target = this.graph.exportOf(namespace.module, name);
        switch (target.kind) {
            case "unresolved":
            case "package":
                return new DynamicValue(ctx.module, node, target.message, undefined, target.kind === "package" ? "opaque" : undefined);
            case "arktype":
                return target.value;
            case "arktypeNamespace":
                this.arkObjects.add(target.value);
                return target.value;
            case "binding":
            case "expression": {
                const result = this.exportValue(target);
                if (result.error !== undefined)
                    throw result.error;
                const depth = changeableDepthOf(result.value);
                const written = depth > 0 &&
                    ((target.kind === "binding" &&
                        this.writtenIn(target.binding, target.module, depth, ctx)) ||
                        this.writtenThroughThis(exportLabelOf(target), result.value, depth, ctx));
                if (written)
                    return new DynamicValue(target.module, node, written);
                if (depth > 0)
                    addHolder(ctx.trace, ...holderOf(target), depth);
                if (readsAgain(result.value))
                    mergeTrace(ctx.trace, result.trace);
                else
                    addHoldersOf(ctx.trace, result.trace);
                return this.consume(lookupOf(exportRootOf(target), result.value, result.declaration), ctx);
            }
        }
        return this.reject(node, ctx, "reads a nested namespace import");
    }
    notOwnData(node, ctx) {
        return this.reject(node, ctx, "does not read an own data property");
    }
    evaluateCall(node, ctx) {
        const transpiledEnum = this.transpiledEnumOf(node, ctx);
        if (transpiledEnum)
            return transpiledEnum;
        const callee = this.calleeOf(node, ctx);
        if (!("fn" in callee))
            return callee;
        const { fn, receiver } = callee;
        if (fn === shortCircuit)
            return fn;
        if (node.optional && (fn === null || fn === undefined))
            return shortCircuit;
        const args = [];
        for (const arg of node.arguments) {
            if (arg.type !== "SpreadElement")
                args.push(this.evaluate(arg, ctx));
            else {
                const items = this.spreadItemsOf(arg, ctx);
                if (isDynamic(items))
                    return items;
                args.push(...items);
            }
        }
        return this.call(fn, receiver, args, node, ctx);
    }
    // a TypeScript enum as a transpiler writes it, Vite's, esbuild's, SWC's
    // and Babel's alike, the object it reads as the enum declared:
    //
    // let Color = function (Color) {
    // 	Color["Red"] = "red"
    // 	Color[Color["One"] = 1] = "One"
    // 	return Color
    // }({})
    //
    // its argument `{}`, or `Color || {}` where the binding it initializes is
    // declared once, so nothing merges into it. Any other shape is a call
    transpiledEnumOf(node, ctx) {
        const transpiled = transpiledEnumOf(node);
        if (!transpiled)
            return;
        const { param, members, seed } = transpiled;
        // `Color || {}` reads the binding it initializes, which is undefined
        // where nothing else declares it
        if (seed && !isOwnEnumSeed(seed, ctx.module.scopes))
            return;
        const isParam = (node) => node.type === "Identifier" && node.name === param;
        if (!members.length)
            return;
        const result = {};
        for (const [member, valueNode, isNumber] of members) {
            let readsEnum = false;
            walk(valueNode, node => {
                if (isParam(node))
                    readsEnum = true;
                return !readsEnum;
            });
            // a transpiler writes each value the enum reads as its own
            if (readsEnum)
                return this.reject(valueNode, ctx, "reads the enum it defines");
            const value = this.evaluate(valueNode, ctx);
            if (isDynamic(value))
                return value;
            if (typeof value !== (isNumber ? "number" : "string")) {
                return this.reject(valueNode, ctx, `is not a ${isNumber ? "number" : "string"}`);
            }
            result[member] = value;
            if (isNumber)
                result[value] = member;
        }
        return result;
    }
    calleeOf(node, ctx) {
        const callee = unwrapExpression(node.callee);
        let receiver;
        let fn;
        if (callee.type === "MemberExpression") {
            receiver = this.consume(this.evaluateReference(callee.object, ctx), ctx);
            this.recordRead(callee.object, receiver, ctx);
            if (receiver === shortCircuit)
                return shortCircuit;
            if (isDynamic(receiver))
                return receiver;
            if (callee.optional && (receiver === null || receiver === undefined))
                return shortCircuit;
            const key = this.keyOf(callee, ctx);
            if (isDynamic(key))
                return key;
            const kind = receiverKindOf(receiver);
            if (node.optional && (kind || isPlainContainer(receiver))) {
                const method = Reflect.get(Object(receiver), key);
                if (method === null || method === undefined)
                    return shortCircuit;
            }
            if (kind) {
                fn = methodsByReceiverKind[kind][key];
                if (!fn) {
                    return new DynamicValue(ctx.module, node, `\`${ctx.module.snippetOf(callee)}\` is not one of the build's pure built-ins`);
                }
            }
            else if (isPlainContainer(receiver) && !this.arkObjects.has(receiver)) {
                return new DynamicValue(ctx.module, node, `\`${ctx.module.snippetOf(callee)}\` is a function reached through a property rather than a binding`, undefined, "opaque");
            }
            else {
                fn = this.readMember(receiver, key, callee, ctx);
                if (receiver instanceof ModuleNamespace)
                    receiver = undefined;
            }
        }
        else
            fn = this.evaluate(callee, ctx);
        return { fn, receiver };
    }
    calleeKindOf(fn, receiver) {
        if (hasDomain(fn, "object") && this.standIns.has(fn))
            return "standIn";
        if (pureBuiltins.has(fn) || receiverKindOf(receiver))
            return "builtin";
        if (typeof fn !== "function" || intrinsics.has(fn))
            return;
        return isValidator(fn) || this.validators.has(fn) ? "validator" : "arktype";
    }
    call(fn, receiver, args, node, ctx) {
        if (isDynamic(fn))
            return fn;
        switch (this.calleeKindOf(fn, receiver)) {
            case "standIn": {
                const standIn = this.standIns.get(fn);
                if (this.activeCall?.isDefining)
                    this.markCalled(standIn, false);
                if (standIn.closure && staticBodyOf(standIn.closure.node)) {
                    const result = this.interpretCall(standIn.closure, args, node, ctx);
                    if (!ctx.env &&
                        ctx.site?.module === ctx.module &&
                        node !== ctx.site.node &&
                        contains(ctx.site.node, node) &&
                        !isDynamic(result) &&
                        this.isPassable(node, ctx.site)) {
                        ctx.site.calls.push([
                            node,
                            result,
                            standIn.closure.node,
                            standIn.closure.module
                        ]);
                    }
                    return result;
                }
                // e.g. `useAccount()`, a hook by its name, whose result no way of
                // writing it makes static
                const isHook = !!standIn.closure &&
                    /^use[\dA-Z]/.test(declaredNameOf(standIn.closure.node) ?? "");
                return this.reject(node, ctx, isHook ? hookCallReason : ("calls a function the build does not interpret"), isHook || !standIn.closure ?
                    undefined
                    : this.notStaticHelper(standIn), "opaque");
            }
            case "builtin":
                return this.callNative(fn, args, receiver, node, ctx);
            case "validator":
                return this.reject(node, ctx, "validates data, which happens at runtime", undefined, "validation");
            case "arktype":
                if (fn !== configure)
                    return this.callArktype(fn, args, receiver, node, ctx);
                // e.g. in a helper, which a precompiled call no longer runs
                return ctx.env ?
                    this.reject(node, ctx, "configures arktype as the function runs, which a call the build precompiles doesn't")
                    : this.configurationOf(node, args[0], ctx);
        }
        return this.reject(node, ctx, "does not call a static helper or pure built-in");
    }
    configurationOf(call, received, ctx) {
        return this.withActive(() => {
            const cached = !ctx?.env && this.configurationsByNode.get(call);
            if (cached)
                return cached;
            const result = findDynamic(received) ?? mergeConfigs({}, received);
            if (!ctx?.env)
                this.configurationsByNode.set(call, result);
            return result;
        });
    }
    // the one path from interpreted to native code
    callNative(fn, args, receiver, node, ctx, { isNew = false } = {}) {
        const dynamic = findDynamic([receiver, ...args]);
        if (dynamic)
            return dynamic;
        // esbuild's keepNames under tsx
        if (fn === Object.defineProperty && !isNew && this.isNaming(args, ctx))
            return args[0];
        const builtin = (isNew ? pureConstructors : pureBuiltins).get(fn);
        if (!builtin) {
            return isNew ?
                this.reject(node, ctx, "constructs a value other than a Date or RegExp", undefined, "opaque")
                : this.reject(node, ctx, "does not call a static helper or pure built-in");
        }
        const problem = (builtin.writes &&
            !(node.type === "CallExpression" &&
                node.arguments[0] &&
                /^(Object|Array)Expression$/.test(unwrapExpression(node.arguments[0]).type))) ?
            "writes to an object other than a new object or array literal"
            : (builtin.check?.(args, receiver) ??
                this.conversionOf(builtin, args, receiver));
        if (problem)
            return this.reject(node, ctx, problem);
        let result;
        const previous = this.activeCall;
        this.activeCall = {
            ctx,
            isArktype: false,
            isDefining: !!previous?.isDefining
        };
        try {
            result =
                isNew ? Reflect.construct(fn, args) : Reflect.apply(fn, receiver, args);
        }
        catch (e) {
            if (e instanceof DynamicValue)
                return e;
            throw this.thrown(e, node, ctx);
        }
        finally {
            this.activeCall = previous;
        }
        return this.admit(result, node, ctx);
    }
    isNaming([target, key, descriptor], ctx) {
        const standIn = hasDomain(target, "object") ? this.standIns.get(target) : undefined;
        return (standIn?.kind === "function" &&
            standIn.module === ctx.module &&
            key === "name" &&
            isPlainContainer(descriptor) &&
            Reflect.ownKeys(descriptor).length === 2 &&
            typeof Reflect.get(descriptor, "value") === "string" &&
            Reflect.get(descriptor, "configurable") === true);
    }
    conversionOf(builtin, args, receiver) {
        const objects = builtin.objects ?? [];
        for (let i = 0; i < args.length; i++) {
            if (!hasDomain(args[i], "object"))
                continue;
            const kind = objects[Math.min(i, objects.length - 1)];
            if (kind === "object" ||
                (kind === "RegExp" && args[i] instanceof RegExp) ||
                (kind === "callback" && this.standIns.get(args[i])?.closure))
                continue;
            return conversionProblem;
        }
        if (Array.isArray(receiver) &&
            !builtin.objectElements &&
            receiver.some(element => hasDomain(element, "object")))
            return conversionProblem;
    }
    // a Type's .encode, read where arktype/codecs or arktype/graph has run
    encodes(object, ctx) {
        if (!this.importsCodecs || !hasArkKind(object, "root"))
            return true;
        return (this.importsCodecs(ctx.module) ||
            (!!ctx.site && this.importsCodecs(ctx.site.module)));
    }
    // a Type's .project, read where arktype/graph has run
    projects(object, ctx) {
        if (!this.importsGraph || !hasArkKind(object, "root"))
            return true;
        return (this.importsGraph(ctx.module) ||
            (!!ctx.site && this.importsGraph(ctx.site.module)));
    }
    claimParseError(e, ctx) {
        if (e instanceof ParseError && ctx.site && !this.parseErrorSites.has(e))
            this.parseErrorSites.set(e, ctx.site);
    }
    thrown(e, node, ctx) {
        return e instanceof DynamicValue || e instanceof ParseError ?
            e
            : this.reject(node, ctx, `throws ${String(e)} at build`);
    }
    reducesPatterns(ctx) {
        if (!this.importsPatterns)
            return false;
        return (this.importsPatterns(ctx.module) ||
            (!!ctx.site && this.importsPatterns(ctx.site.module)));
    }
    callArktype(fn, args, receiver, node, ctx) {
        ctx.site?.requests.push([node, ctx.module]);
        const converted = [];
        for (const arg of args) {
            const value = this.toArktype(arg);
            if (isDynamic(value))
                return value;
            converted.push(value);
        }
        if (ctx.site) {
            collectHoles(converted, ctx.site.holes, this.standIns);
            ctx.site.arktypeArguments.push(receiver, ...converted);
        }
        const opaque = this.opaqueStandInOf([receiver, converted]);
        const previous = this.activeCall;
        const previousDefer = $ark.deferDefaultCheck;
        const previousReached = $ark.reached;
        const previousPatterns = $ark.patterns;
        this.activeCall = { ctx, isArktype: true, isDefining: true };
        $ark.deferDefaultCheck = this.deferDefaultCheck;
        $ark.reached = this.reached;
        $ark.patterns = this.reducesPatterns(ctx) ? patternAlgebra : undefined;
        try {
            const result = this.admit(Reflect.apply(fn, receiver, converted), node, ctx);
            if (isDynamic(result))
                return result;
            if (isPlainContainer(result))
                this.arkObjects.add(result);
            else if (ctx.site && hasArkKind(result, "root"))
                ctx.site.roots.push(result);
            else if (hasArkKind(result, "scope") &&
                !this.definitionsByScope.has(result))
                this.definitionsByScope.set(result, converted[0]);
            if (opaque && hasDomain(result, "object"))
                this.opaqueStandInsByValue.set(result, opaque);
            if (ctx.site && this.opts.droppedNarrow !== false) {
                recordDroppedNarrows({
                    fn,
                    receiver,
                    args: converted,
                    result,
                    node,
                    module: ctx.module,
                    site: ctx.site,
                    spreadsByObject: this.spreadsByObject,
                    stringPropsByObject: this.stringPropsByObject
                });
            }
            return result;
        }
        catch (e) {
            // what arktype throws over a stand-in says nothing of its value
            if (opaque && !isDynamic(e)) {
                throw this.reject(node, ctx, `reads the structure of \`${opaque.module.snippetOf(opaque.node)}\`, which is not static`, opaque.dynamic);
            }
            const introspection = ctx.site?.node === node && ctx.site.introspection;
            // a JSON Schema arktype can't write throws at each call instead
            if (introspection &&
                introspection.member === "toJsonSchema" &&
                this.opts.runtime !== "arktype" &&
                e instanceof ToJsonSchema.Error &&
                e.message.search(holeNamePattern) === -1) {
                introspection.thrown = e;
                return;
            }
            this.claimParseError(e, ctx);
            throw this.thrown(e, node, ctx);
        }
        finally {
            this.activeCall = previous;
            $ark.deferDefaultCheck = previousDefer;
            $ark.reached = previousReached;
            $ark.patterns = previousPatterns;
        }
    }
    deferDefaultCheck = (node, value, key, owner) => {
        const site = this.activeCall?.ctx.site;
        if (!site || !this.holdsStandIn(node.in))
            return false;
        // one the build ran is checked, so nothing is left for where it's created
        if (this.passesAtBuild(node.in, value))
            return true;
        const check = [node, value, key];
        site.reached.push(check);
        if (owner) {
            let checks = this.checksByOwner.get(owner);
            if (!checks)
                this.checksByOwner.set(owner, (checks = []));
            checks.push([check, site.module]);
        }
        return true;
    };
    reached = {
        node: node => {
            const site = this.activeCall?.ctx.site;
            const checks = this.checksByOwner.get(node);
            if (site && checks)
                for (const [check] of checks)
                    site.reached.push(check);
        },
        cached: (cache, key) => {
            const site = this.activeCall?.ctx.site;
            for (const reached of this.reachedByEntry.get(cache)?.get(key) ?? [])
                site?.reached.push(reached);
        },
        alias: ($, alias) => {
            // one tuple per alias, so an entry computed again stores each alias once
            let aliases = this.aliasesByScope.get($);
            if (!aliases)
                this.aliasesByScope.set($, (aliases = new Map()));
            let reached = aliases.get(alias);
            if (!reached)
                aliases.set(alias, (reached = [$, alias]));
            this.activeCall?.ctx.site?.reached.push(reached);
        },
        mark: () => this.activeCall?.ctx.site?.reached.length,
        // an entry computed again reaches what each computation did
        store: (mark, cache, key) => {
            const reached = this.activeCall?.ctx.site?.reached;
            if (mark === undefined || !reached || reached.length === mark)
                return;
            let entries = this.reachedByEntry.get(cache);
            if (!entries)
                this.reachedByEntry.set(cache, (entries = new Map()));
            let stored = entries.get(key);
            if (!stored)
                entries.set(key, (stored = new Set()));
            for (let i = mark; i < reached.length; i++)
                stored.add(reached[i]);
        }
    };
    // Whether a default passes what checks it, as the build can tell: each
    // narrow it reaches is a static helper, which returns of the default what it
    // would where the Type is created, and can't tell it's passed no ctx. A
    // validator the build writes then holds no check of it. One it can't run, or
    // that rejects the default, is left to check it there, where it throws
    passesAtBuild(input, value) {
        const ctx = this.activeCall?.ctx;
        // arktype creates the node itself, and checks what it creates
        if (!ctx || this.opts.runtime === "arktype")
            return false;
        const previous = this.defaultCtx;
        // what a narrow reads decides the site's value only if the default passes
        const checking = (this.defaultCtx = { ...ctx, trace: emptyTrace() });
        const interpreted = ctx.site && new Set(ctx.site.interpreted);
        let passes = false;
        try {
            passes = input.allows(value);
        }
        catch {
            // e.g. a narrow that isn't a static helper, as its call says
        }
        finally {
            this.defaultCtx = previous;
        }
        // Only one that read no value but the default has passed whatever the
        // program holds as the Type is created: another's site would compare
        // what it read, and fail a program whose value passes too. A function
        // another module exports, which the narrow called, is the site's helper
        // as one its definition calls is: the same wherever nothing replaces it
        const { reads, readFirst, declared, holders } = checking.trace;
        passes &&= ![reads, readFirst, declared, holders].some(read => read.length);
        if (passes)
            mergeTrace(ctx.trace, checking.trace);
        else if (interpreted)
            ctx.site.interpreted = interpreted;
        return passes;
    }
    // what a function arktype calls with a default returns of it alone
    testDefault(ctx, standIn, value) {
        const closure = standIn.closure;
        if (!closure ||
            // another module's can be replaced where the program runs
            closure.module !== ctx.site?.module ||
            !staticBodyOf(closure.node) ||
            !passesWithoutCtx(closure.node))
            throw this.calledAtDefinition(standIn, undefined);
        const result = this.interpretCall(closure, [value], closure.node, ctx);
        if (isDynamic(result))
            throw result;
        return result;
    }
    // e.g. a narrow or a writer, which checking a default would call
    holdsStandIn(root) {
        return [root, ...root.references].some(node => [
            ...(node.is("predicate") ? [node.predicate] : []),
            ...Object.values(node.meta)
        ].some(value => typeof value === "function" && this.standIns.has(value)));
    }
    opaqueStandInOf(value, seen = new Set()) {
        if (!hasDomain(value, "object") || seen.has(value))
            return;
        seen.add(value);
        const standIn = this.standIns.get(value);
        if (standIn)
            return standIn.kind === "opaque" ? standIn : undefined;
        const opaque = this.opaqueStandInsByValue.get(value);
        if (opaque || !isPlainContainer(value))
            return opaque;
        for (const k of Reflect.ownKeys(value)) {
            const result = this.opaqueStandInOf(Reflect.get(value, k), seen);
            if (result)
                return result;
        }
    }
    toArktype(value) {
        if (isDynamic(value)) {
            if (!value.isOpaque)
                return value;
            let opaque = this.opaqueByDynamic.get(value);
            if (!opaque) {
                opaque = this.opaqueStandIn(value);
                this.opaqueByDynamic.set(value, opaque);
            }
            return opaque;
        }
        if (value instanceof ModuleNamespace) {
            return new DynamicValue(value.module, value.module.program, "a namespace import used as a value is not in the static subset");
        }
        if (!isPlainContainer(value))
            return value;
        let copy;
        for (const k of Reflect.ownKeys(value)) {
            const child = Reflect.get(value, k);
            const converted = this.toArktype(child);
            if (isDynamic(converted))
                return converted;
            if (converted === child)
                continue;
            copy ??=
                Array.isArray(value) ?
                    [...value]
                    : Object.assign(Object.create(Object.getPrototypeOf(value)), value);
            Reflect.set(copy, k, converted);
        }
        return copy ?? value;
    }
    interpretCall(closure, args, node, ctx) {
        if (ctx.depth > maxDepth)
            return this.reject(node, ctx, "nests static helper calls too deeply");
        const callCtx = {
            ...ctx,
            module: closure.module,
            env: createEnvironment(closure.env),
            depth: ctx.depth + 1
        };
        const params = runtimeParamsOf(closure.node);
        for (let i = 0; i < params.length; i++) {
            const param = params[i];
            if (param.type === "RestElement")
                this.destructure(param.argument, args.slice(i), callCtx);
            else
                this.destructure(param, args[i], callCtx);
        }
        addHelper(ctx.trace.helpers, closure.node, closure.module);
        if (ctx.site && closure.module === ctx.site.module)
            ctx.site.interpreted.add(closure.node);
        const declarators = staticConstsOf(closure.node);
        for (const declarator of declarators)
            this.declareUnset(declarator.id, callCtx);
        for (const declarator of declarators) {
            const value = this.evaluate(declarator.init, callCtx);
            // even one nothing reads, which the program may run for its effect
            const dynamic = findDynamic(value);
            if (dynamic)
                return dynamic;
            this.destructure(declarator.id, value, callCtx);
        }
        const result = this.evaluate(staticBodyOf(closure.node), callCtx);
        if (isDynamic(result) && !result.isOpaque)
            return result;
        // e.g. `note()` in `(max, tag = note()) => ...`, run for its effect
        // though the precompiled call drops it
        const env = callCtx.env;
        const unread = [...env.valuesByBinding].flatMap(([binding, value]) => env.read.has(binding) ? [] : [value]);
        if (params[params.length - 1]?.type !== "RestElement")
            unread.push(...args.slice(params.length));
        const dynamic = this.dynamicIn(unread);
        // e.g. `saved` in `(saved: Address) => Address.narrow(a => !isSame(a,
        // saved))`, which only the function the call creates reads, as it
        // validates: a site holding that function receives it from the call, so
        // the call runs as written, with what it's passed
        return dynamic && !this.holdsFunctionOf(result, env) ?
            dynamic.asOperand()
            : result;
    }
    // whether a value holds a function a call created, which closes over the
    // call's parameters
    holdsFunctionOf(value, env) {
        for (const hole of this.holesIn(value)) {
            if (hasDomain(hole, "object") &&
                this.standIns.get(hole)?.closure?.env === env)
                return true;
        }
        return false;
    }
    // as findDynamic, remembering containers that hold none
    dynamicIn(value) {
        const walked = [];
        const find = (value) => {
            if (isDynamic(value))
                return value;
            if (!isPlainContainer(value) || this.dynamicFree.has(value))
                return;
            // nothing writes to a container interpreted code holds
            this.dynamicFree.add(value);
            walked.push(value);
            for (const k of Reflect.ownKeys(value)) {
                const dynamic = find(Reflect.get(value, k));
                if (dynamic)
                    return dynamic;
            }
        };
        const dynamic = find(value);
        if (dynamic)
            for (const container of walked)
                this.dynamicFree.delete(container);
        return dynamic;
    }
    // a const read before its declarator runs throws, so it refuses the call
    declareUnset(pattern, ctx) {
        walk(pattern, node => {
            if (isFunctionNode(node))
                return false;
            const binding = ctx.module.scopes.bindingsById.get(node);
            if (binding) {
                ctx.env.valuesByBinding.set(binding, new DynamicValue(ctx.module, node, `\`${binding.name}\` is read before its declaration (${ctx.module.positionOf(node)})`));
            }
            return true;
        });
    }
    evaluateNew(node, ctx) {
        const callee = this.evaluate(node.callee, ctx);
        if (isDynamic(callee))
            return callee;
        const args = [];
        for (const arg of node.arguments) {
            const value = arg.type === "SpreadElement" ?
                this.spreadItemsOf(arg, ctx)
                : this.evaluate(arg, ctx);
            if (isDynamic(value))
                return value;
            if (arg.type === "SpreadElement")
                args.push(...value);
            else
                args.push(value);
        }
        return this.callNative(callee, args, undefined, node, ctx, {
            isNew: true
        });
    }
    holeNameOf(node, module, name) {
        return this.opts.runtime === "arktype" ?
            ""
            : holeNameOf(name, module.path, this.placeAmongNamed(node, module));
    }
    // where a function is among those its module declares with its name
    placeAmongNamed(node, module) {
        let places = this.namedPlaces.get(module);
        if (!places) {
            const functions = [];
            walk(module.program, child => {
                if (isFunctionNode(child) ||
                    child.type === "ClassDeclaration" ||
                    child.type === "ClassExpression")
                    functions.push(child);
                return true;
            });
            places = namedPlacesOf(functions, f => f.start, f => declaredNameOf(f));
            this.namedPlaces.set(module, places);
        }
        return places.get(node);
    }
    functionStandIn(closure, node) {
        // one stand-in per expression, however often it's evaluated
        const evaluated = !closure.env && this.standInsByNode.get(closure.node);
        if (evaluated)
            return evaluated;
        const arity = parameterCount(closure.node);
        const name = this.holeNameOf(closure.node, closure.module, declaredNameOf(closure.node));
        const standIn = createStandIn("function", closure.module, node, {
            closure,
            arity
        });
        const target = closure.node.type === "ArrowFunctionExpression" ?
            createArrowTarget()
            : createClassTarget(undefined);
        if (name)
            this.standInsByName.set(name, standIn);
        const proxy = Interpreter.createStandInProxy({
            kind: "function",
            target,
            length: arity,
            name
        });
        this.standIns.set(proxy, standIn);
        proveFunction(proxy, closure.node, this.opts.runtime !== "arktype");
        if (!closure.env)
            this.standInsByNode.set(closure.node, proxy);
        return proxy;
    }
    traceOf(f) {
        return this.withActive(() => {
            const previous = this.looseTrace;
            const trace = (this.looseTrace = emptyTrace());
            try {
                return [f(), trace];
            }
            finally {
                this.looseTrace = previous;
            }
        });
    }
    markCalled(standIn, isDirect) {
        const call = isDirect ?
            (standIn.call ??= { standIn, isDirect })
            : (standIn.indirectCall ??= { standIn, isDirect });
        this.activeCall?.ctx.site?.reached.push(call);
    }
    // whether arktype checked it is a Standard Schema defining the site's value
    checkedAsSchema(site, standIn) {
        return site.reached.includes(standIn);
    }
    // whether arktype called it while defining the site's value, or code it
    // ran did, as the site or a cache entry it reused reached. `isDirect` asks
    // for arktype's own calls alone, or, where false, for those of code it ran
    calledIn(site, value, isDirect) {
        const standIn = hasDomain(value, "object") && this.standIns.get(value);
        return (!!standIn &&
            site.reached.some(reached => isCall(reached) &&
                reached.standIn === standIn &&
                (isDirect === undefined || reached.isDirect === isDirect)));
    }
    callStandIn(standIn, args) {
        if (this.defaultCtx)
            return this.testDefault(this.defaultCtx, standIn, args[0]);
        const active = this.activeCall;
        if (active?.isArktype)
            this.markCalled(standIn, true);
        else if (active?.isDefining)
            this.markCalled(standIn, false);
        const closure = standIn.closure;
        if (!staticBodyOf(closure.node)) {
            throw active?.isArktype === false ?
                this.notStaticHelper(standIn)
                : this.calledAtDefinition(standIn, undefined);
        }
        const ctx = active?.ctx ?? {
            ...rootContext(closure.module, undefined),
            trace: this.looseTrace ?? emptyTrace()
        };
        const params = runtimeParamsOf(closure.node);
        for (let i = 0; i < args.length; i++) {
            const param = params[Math.min(i, params.length - 1)] ?? closure.node;
            const admitted = this.admit(args[i], param, { ...ctx, module: closure.module }, receivedNameProblem);
            if (isDynamic(admitted))
                throw admitted;
        }
        const result = this.interpretCall(closure, args, closure.node, ctx);
        if (!active?.isArktype) {
            if (isDynamic(result))
                throw result;
            return result;
        }
        // a callback arktype passes data, like a narrow deciding a unit, returns
        // data it reads, if only for its truthiness, which no stand-in holds
        const converted = this.toArktype(args.length && isDynamic(result) ? result.asOperand() : result);
        if (isDynamic(converted)) {
            throw converted.hasCode("unsupported") ? converted : (this.calledAtDefinition(standIn, converted));
        }
        return converted;
    }
    notStaticHelper(standIn) {
        const { node: fn, module } = standIn.closure;
        const statement = unstaticStatementOf(fn);
        const isLast = fn.body?.type === "BlockStatement" &&
            statement === fn.body.body[fn.body.body.length - 1];
        return new DynamicValue(module, standIn.node, `${this.labelOf(standIn)} is not a static helper: ${fn.async ? "it's async"
            : fn.generator ? "it's a generator"
                : statement ?
                    `it ${isLast ? "ends with" : "runs"} \`${module.snippetOf(statement)}\` (${module.positionOf(statement)}), where a static helper holds only consts, \`if\`s that return and a final \`return\``
                    : "its body is not one expression, or consts, `if`s that return and a final `return`"}`);
    }
    calledAtDefinition(standIn, cause) {
        return new DynamicValue(standIn.module, standIn.node, `arktype calls ${this.labelOf(standIn)} while defining the type, so it must be a static helper`, cause ??
            standIn.dynamic ??
            (standIn.closure ? this.notStaticHelper(standIn) : undefined), "callback");
    }
    classStandIn(node, ctx) {
        const evaluated = !ctx.env && this.standInsByNode.get(node);
        if (evaluated)
            return evaluated;
        const base = node.superClass ? this.evaluate(node.superClass, ctx) : undefined;
        const effect = node.body.body.find(element => !((element.type === "MethodDefinition" && element.kind === "method") ||
            (element.type === "PropertyDefinition" &&
                (element.declare || !element.value)) ||
            element.type === "TSIndexSignature"));
        const target = createClassTarget(base);
        const constructor = node.body.body.find(element => element.type === "MethodDefinition" && element.kind === "constructor");
        const length = constructor ? parameterCount(constructor.value) : 0;
        const name = this.holeNameOf(node, ctx.module, declaredNameOf(node));
        const standIn = createStandIn("class", ctx.module, node, { effect });
        if (name)
            this.standInsByName.set(name, standIn);
        const hasStatic = (name) => node.body.body.some(element => element.type === "StaticBlock" ||
            ((element.type === "PropertyDefinition" ||
                element.type === "MethodDefinition" ||
                element.type === "AccessorProperty") &&
                element.static &&
                (element.computed ||
                    (name !== undefined &&
                        element.key.type === "Literal" &&
                        element.key.value === name))));
        const proxy = Interpreter.createStandInProxy({
            kind: "class",
            target,
            length,
            name,
            mayBeStandardSchema: hasStatic("~standard"),
            mayHaveHasInstance: hasStatic() || (!!node.superClass && typeof base !== "function")
        });
        this.standIns.set(proxy, standIn);
        if (!ctx.env)
            this.standInsByNode.set(node, proxy);
        return proxy;
    }
    opaqueStandIn(dynamic) {
        const standIn = createStandIn("opaque", dynamic.module, dynamic.node, {
            dynamic
        });
        // arktype may only check whether it's a Standard Schema
        const proxy = Interpreter.createStandInProxy({
            kind: "opaque",
            target: createClassTarget(undefined)
        });
        this.standIns.set(proxy, standIn);
        return proxy;
    }
    // answers only what arktype's facts module reads, refusing the rest. Built in
    // a static method so trap closures hold only primitives and never pin
    // Interpreter/Precompiler/SourceModule ASTs when arktype caches a node
    // holding a stand-in in $ark or in V8's KeptObjects during a sync batch.
    static createStandInProxy({ kind, target, length, name, mayBeStandardSchema = false, mayHaveHasInstance = false }) {
        const refuse = () => {
            const [interpreter, standIn] = requireStandIn(proxy);
            return interpreter.refuse(standIn);
        };
        const handler = kind === "opaque" ?
            {
                apply: () => {
                    const [interpreter, standIn] = requireStandIn(proxy);
                    interpreter.markCalled(standIn, true);
                    throw interpreter.calledAtDefinition(standIn, undefined);
                },
                construct: () => {
                    const [interpreter, standIn] = requireStandIn(proxy);
                    throw interpreter.calledAtDefinition(standIn, undefined);
                },
                defineProperty: refuse,
                deleteProperty: refuse,
                get: (_, k) => (k === arkKind ? undefined : refuse()),
                getOwnPropertyDescriptor: refuse,
                getPrototypeOf: () => Object.prototype,
                has: (_, k) => {
                    if (k !== "~standard")
                        refuse();
                    const resolved = resolveStandIn(proxy);
                    if (resolved)
                        resolved[0].activeCall?.ctx.site?.reached.push(resolved[1]);
                    return true;
                },
                isExtensible: refuse,
                ownKeys: refuse,
                preventExtensions: refuse,
                set: refuse,
                setPrototypeOf: refuse
            }
            : {
                apply: (_, __, args) => {
                    const [interpreter, standIn] = requireStandIn(proxy);
                    if (kind === "class") {
                        interpreter.markCalled(standIn, true);
                        const node = standIn.node;
                        throw new DynamicValue(standIn.module, node, `arktype calls the class${node.id ? ` \`${node.id.name}\`` : ""} (${standIn.module.positionOf(node)}) as a function, which throws a TypeError`, undefined, "callback");
                    }
                    return interpreter.callStandIn(standIn, args);
                },
                construct: (fnTarget, args, newTarget) => {
                    const [interpreter, standIn] = requireStandIn(proxy);
                    if (kind === "class") {
                        interpreter.markCalled(standIn, true);
                        if (standIn.effect) {
                            throw interpreter.calledAtDefinition(standIn, new DynamicValue(standIn.module, standIn.effect, `\`${standIn.module.snippetOf(standIn.effect)}\` runs when the class is constructed`));
                        }
                        return Reflect.construct(fnTarget, args, newTarget);
                    }
                    throw interpreter.calledAtDefinition(standIn, undefined);
                },
                defineProperty: refuse,
                deleteProperty: refuse,
                get: (fnTarget, k) => k === "length" ? length
                    : k === "name" ? name
                        : (answersFact(k) ||
                            (k === Symbol.hasInstance && !mayHaveHasInstance)) ?
                            Reflect.get(fnTarget, k)
                            : refuse(),
                getOwnPropertyDescriptor: refuse,
                getPrototypeOf: fnTarget => Reflect.getPrototypeOf(fnTarget),
                // arktype checks whether a function is a Standard Schema
                has: (fnTarget, k) => k === "~standard" && !mayBeStandardSchema ?
                    Reflect.has(fnTarget, k)
                    : refuse(),
                isExtensible: refuse,
                ownKeys: refuse,
                preventExtensions: refuse,
                set: refuse,
                setPrototypeOf: refuse
            };
        const proxy = new Proxy(target, handler);
        return proxy;
    }
    // rejects arktype's placeholders and registry names in what it returns
    admit(value, node, ctx, problemOf = printedNameProblem) {
        const seen = new Set();
        const unstable = this.unstableIn(value, seen);
        if (!unstable) {
            // nothing writes to a container interpreted code holds, so it stays clean
            for (const container of seen)
                this.admitted.add(container);
            return value;
        }
        if (unstable === "registry")
            return this.reject(node, ctx, unstableArkProblem);
        return this.reject(node, ctx, `(${ctx.module.positionOf(node)}) ${problemOf(this.labelOf(unstable))}`, undefined, "unsupported");
    }
    unstableIn(value, seen) {
        if (value instanceof RegExp)
            return this.unstableIn(value.source, seen);
        if (typeof value === "string") {
            for (const name of value.match(holeNamePattern) ?? []) {
                const standIn = this.standInsByName.get(name);
                if (standIn)
                    return standIn;
            }
            return value.includes("$ark.") ? "registry" : undefined;
        }
        if (!isPlainContainer(value) || seen.has(value) || this.admitted.has(value))
            return;
        seen.add(value);
        for (const k of Reflect.ownKeys(value)) {
            const descriptor = Reflect.getOwnPropertyDescriptor(value, k);
            const unstable = this.unstableIn(k, seen) ?? this.unstableIn(descriptor.value, seen);
            if (unstable)
                return unstable;
        }
    }
    nameOf(standIn) {
        return (standIn.closure?.name ||
            bindingOfFunction(standIn.node, standIn.module)?.name);
    }
    labelOf(standIn) {
        const name = this.nameOf(standIn);
        return `${name ? `\`${name}\``
            : standIn.kind === "class" ? "a class"
                : "a function"} (${standIn.module.positionOf(standIn.node)})`;
    }
    refuse(standIn) {
        throw new DynamicValue(standIn.module, standIn.node, `arktype reads \`${standIn.module.snippetOf(standIn.node)}\` while defining the type, so it must be static`, standIn.dynamic);
    }
}
// `this` in a non-arrow function or a class's members is its own
const bindsThis = (node) => node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration" ||
    node.type === "ClassBody";
// the facts arktype reads from a function or class besides name and length
const answersFact = (k) => k === arkKind || k === "constructor" || k === "prototype" || k === "toJSON";
const isMemberObject = (node) => node.parent?.type === "MemberExpression" && node.parent.object === node;
const isReference = (node) => {
    const { type } = unwrapExpression(node);
    return type === "Identifier" || type === "MemberExpression";
};
export const isDynamic = (value) => value instanceof DynamicValue;
// Types, matchers and typed functions validate their arguments
const isValidator = (value) => hasArkKind(value, "root") || value instanceof InternalTypedFn;
// values the program can change after the build reads them
const isChangeable = (value) => isPlainContainer(value) || value instanceof Date || value instanceof RegExp;
// e.g. a Type a Module's creation created, at any depth
const holdsMember = (module, value) => hasArkKind(module, "module") &&
    Object.values(module).some(member => member === value || holdsMember(member, value));
const depthsByValue = new WeakMap();
// how many levels down a value holds what the program can change: 1 for
// `{ a: type("string") }`, 2 for `{ inner: { a: "string" } }`, and unbounded
// for one holding itself or a getter, which may return anything
export const changeableDepthOf = (value, seen = new Set()) => {
    // a site reads a Date or RegExp at run time, so a setter changes nothing
    // the build baked
    if (!isPlainContainer(value))
        return 0;
    let depth = depthsByValue.get(value);
    if (depth !== undefined)
        return depth;
    // a value reaching one being counted holds itself
    if (seen.has(value))
        return Infinity;
    depth = 1;
    seen.add(value);
    for (const k of Reflect.ownKeys(value)) {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, k);
        depth = Math.max(depth, "value" in descriptor ?
            1 + changeableDepthOf(descriptor.value, seen)
            : Infinity);
    }
    seen.delete(value);
    depthsByValue.set(value, depth);
    return depth;
};
// a Generic parses its body per instantiation, a Scope its aliases lazily
const readsAgain = (value) => hasArkKind(value, "generic") ||
    hasArkKind(value, "scope") ||
    (hasArkKind(value, "module") &&
        Object.values(Object.getOwnPropertyDescriptors(value)).some(descriptor => "value" in descriptor && readsAgain(descriptor.value)));
export const findDynamic = (value, isWanted = () => true, seen = new Set()) => {
    if (isDynamic(value))
        return isWanted(value) ? value : undefined;
    if (!isPlainContainer(value) || seen.has(value))
        return;
    seen.add(value);
    for (const k of Reflect.ownKeys(value)) {
        const dynamic = findDynamic(Reflect.get(value, k), isWanted, seen);
        if (dynamic)
            return dynamic;
    }
};
const collectHoles = (value, holes, standIns, seen = new Set()) => {
    if (seen.has(value))
        return;
    seen.add(value);
    if (typeof value === "symbol" ||
        (hasDomain(value, "object") && standIns.has(value))) {
        if (!holes.includes(value))
            holes.push(value);
        return;
    }
    if (!isPlainContainer(value))
        return;
    for (const k of Reflect.ownKeys(value)) {
        if (typeof k === "symbol")
            collectHoles(k, holes, standIns, seen);
        collectHoles(Reflect.get(value, k), holes, standIns, seen);
    }
};
const restOf = (value, used) => {
    const result = {};
    for (const k of Reflect.ownKeys(value)) {
        if (!used.includes(k) &&
            Object.prototype.propertyIsEnumerable.call(value, k))
            defineData(result, k, Reflect.get(value, k));
    }
    return result;
};
const receiverKindOf = (value) => typeof value === "string" ? "string"
    : typeof value === "number" ? "number"
        : Array.isArray(value) ? "array"
            : value instanceof Date ? "date"
                : undefined;
const defineData = (o, k, v) => Object.defineProperty(o, k, {
    value: v,
    writable: true,
    enumerable: true,
    configurable: true
});
const createEnvironment = (parent) => ({
    valuesByBinding: new Map(),
    read: new Set(),
    parent
});
const emptyTrace = () => ({
    reads: [],
    helpers: [],
    exportedFunctions: [],
    readFirst: [],
    declared: [],
    holders: []
});
const rootContext = (module, node) => ({
    module,
    env: undefined,
    trace: emptyTrace(),
    site: undefined,
    origin: node && { module, node },
    depth: 0
});
const mergeTrace = (into, from) => {
    for (const read of from.reads)
        into.reads.push(read);
    for (const [node, module] of from.helpers)
        addHelper(into.helpers, node, module);
    for (const read of from.exportedFunctions)
        into.exportedFunctions.push(read);
    for (const read of from.readFirst)
        into.readFirst.push(read);
    for (const declared of from.declared)
        into.declared.push(declared);
    addHoldersOf(into, from);
};
// what a value was read off, which another module may write before the
// binding holding it is set, as `const { c } = H` reads `H`
const addHoldersOf = (into, from) => {
    for (const holder of from.holders)
        addHolder(into, ...holder);
};
// e.g. `exports.a` of a CommonJS module, read as its name is
export const holderLabelOf = (module, holder) => holder === "default" ? `the default export of ${module.path}`
    : typeof holder === "string" ? `\`${holder}\``
        : `\`${holder.name}\``;
const exportLabelOf = (target) => holderLabelOf(...holderOf(target));
const holderOf = (target) => [
    target.module,
    target.kind === "binding" ? target.binding : (target.name ?? "default")
];
const addHolder = (trace, module, holder, depth) => {
    const added = trace.holders.find(([m, h]) => m === module && h === holder);
    if (!added)
        trace.holders.push([module, holder, depth]);
    else
        added[2] = Math.max(added[2], depth);
};
const addHelper = (helpers, node, module) => {
    if (!helpers.some(([n]) => n === node))
        helpers.push([node, module]);
};
// the earliest offset that can run `node`, through an import cycle too
const runPointOf = (node, scope, module, seen = new Set()) => {
    for (let parent = node.parent; parent && parent !== scope; parent = parent.parent) {
        if (parent.type === "ClassBody")
            return runPointOf(parent.parent, scope, module, seen);
        if (!isFunctionNode(parent))
            continue;
        if (seen.has(parent))
            return Infinity;
        seen.add(parent);
        if (isCallableBeforeBody(parent, module))
            return module.program.start;
        const binding = bindingOfFunction(parent, module);
        if (!binding)
            return runPointOf(parent, scope, module, seen);
        let result = binding.exportNames.length && importsValues(module) ?
            setAt(binding)
            : Infinity;
        for (const reference of binding.references)
            result = Math.min(result, runPointOf(reference.id, scope, module, seen));
        return result;
    }
    return node.start;
};
// e.g. a site in an exported function an import cycle can call early
export const runsBeforeBody = (node, module) => runPointOf(node, module.program, module) <= module.program.start;
// whether its module is seen to run `node` as it loads: in a function only where
// it calls it then, and in a constructor or an instance's field only where it
// constructs one then. Not in a method, a function it passes elsewhere or one an
// import cycle may call, as a build mustn't throw where arktype wouldn't
export const isRunAtLoad = (node, module) => isRunAtLoadBy(node, module, new Set());
const isRunAtLoadBy = (node, module, seen) => {
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
        if ((parent.type === "PropertyDefinition" ||
            parent.type === "AccessorProperty") &&
            parent.value === child &&
            !parent.static)
            return isUsedAtLoad(parent.parent.parent, "NewExpression", module, seen);
        if (!isFunctionNode(parent))
            continue;
        // a generator's body runs once it's iterated, and an async one's past an
        // await once every module has loaded
        if (parent.async || parent.generator)
            return false;
        const [operand, operator] = operatorOf(parent);
        // e.g. `(() => type(...))()`
        if (operator?.type === "CallExpression" && operator.callee === operand)
            return isRunAtLoadBy(operator, module, seen);
        if (parent.parent?.type === "MethodDefinition") {
            return (parent.parent.kind === "constructor" &&
                isUsedAtLoad(parent.parent.parent.parent, "NewExpression", module, seen));
        }
        return isUsedAtLoad(parent, "CallExpression", module, seen);
    }
    return true;
};
// whether its module calls a function or constructs a class as it loads
const isUsedAtLoad = (fn, as, module, seen) => {
    if (seen.has(fn))
        return false;
    seen.add(fn);
    return !!bindingOfFunction(fn, module)?.references.some(({ id }) => {
        const [operand, operator] = operatorOf(id);
        return (operator?.type === as &&
            operator.callee === operand &&
            isRunAtLoadBy(operator, module, seen));
    });
};
// e.g. `Base` read by an exported function declared above it
const readsFirst = (node, binding, module) => runPointOf(node, binding.scope.node, module) < setAt(binding);
// e.g. `V.and()` or `V()`, but not `V ?? x` or `V?.and()`
const throwsUnset = (node) => {
    const [operand, parent] = operatorOf(node);
    return ((parent?.type === "MemberExpression" &&
        parent.object === operand &&
        !parent.optional) ||
        (parent?.type === "CallExpression" &&
            parent.callee === operand &&
            !parent.optional));
};
// the expression a variable is only ever set to
export const initOf = (binding) => {
    const { declaration } = binding;
    return (!binding.writes.length &&
        (binding.kind === "const" ||
            binding.kind === "let" ||
            binding.kind === "var") &&
        declaration.type === "VariableDeclarator" &&
        declaration.id === binding.id &&
        declaration.init) ?
        unwrapExpression(declaration.init)
        : undefined;
};
// a binding nothing writes after its declaration creates the value
export const isDeclaredAs = (binding, source) => binding.kind === "function" ?
    !binding.writes.length && binding.declaration === source
    : initOf(binding) === source;
// e.g. `Symbol("tag")`, whose description no read changes
const isSymbolCreation = (node, module) => {
    if (node.type !== "CallExpression" ||
        !node.arguments.every(arg => arg.type === "Literal" && typeof arg.value === "string"))
        return false;
    const callee = unwrapExpression(node.callee);
    const symbol = callee.type === "MemberExpression" && memberNameOf(callee) === "for" ?
        unwrapExpression(callee.object)
        : callee;
    return (symbol.type === "Identifier" &&
        symbol.name === "Symbol" &&
        !module.scopes.byId.get(symbol)?.binding);
};
const setAt = (binding) => {
    if (binding.declaration.type !== "VariableDeclarator")
        return binding.declaration.end;
    let element = binding.id;
    for (let parent = element.parent; parent; parent = element.parent) {
        if ((parent.type === "AssignmentPattern" && parent.left === element) ||
            parent.type === "RestElement" ||
            (parent.type === "Property" && parent.parent?.type === "ObjectPattern"))
            element = parent;
        else
            break;
    }
    return element.end;
};
const staticProblemOf = (binding, module) => binding.kind === "catch" ? "is a caught error"
    : binding.kind === "member" || binding.kind === "namespace" ?
        "is declared in a TypeScript namespace or enum"
        : binding.isAmbient ? "is declared without a value"
            : binding.writes.length ?
                `is ${module.scopes.bindingsById.has(binding.writes[0]) ? "declared again" : "assigned"} at ${module.positionOf(binding.writes[0])}, so its value at the site is not known`
                : isLoopVariable(binding) ? "is a loop variable"
                    : binding.kind === "var" && !isDeclaredInBody(binding) ?
                        "is a `var` declared in a nested statement, which may not run"
                        : undefined;
// e.g. not in a function or loop, which may run it again after a later write
const runsOnceIn = (node, scope) => {
    for (let parent = node.parent; parent && parent !== scope; parent = parent.parent)
        if (isFunctionNode(parent) || isLoop(parent))
            return false;
    return true;
};
export const isLoop = (node) => node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement" ||
    node.type === "WhileStatement" ||
    node.type === "DoWhileStatement";
const isLoopVariable = (binding) => {
    const declaration = binding.declaration.parent;
    const loop = declaration?.parent;
    return ((loop?.type === "ForInStatement" || loop?.type === "ForOfStatement") &&
        loop.left === declaration);
};
// e.g. not `V` in `if (flag) { var V = type("string") }`
const isDeclaredInBody = (binding) => {
    let container = binding.declaration.parent?.parent;
    if (container?.type === "ExportNamedDeclaration")
        container = container.parent;
    const scope = binding.scope.node;
    return container === scope || ("body" in scope && container === scope.body);
};
const parameterCount = (fn) => {
    let count = 0;
    for (const param of runtimeParamsOf(fn)) {
        if (param.type === "AssignmentPattern" || param.type === "RestElement")
            break;
        count++;
    }
    return count;
};
// e.g. a callback passed to a library, which only arktype can define with
// what it's passed
const callersOf = (fn, module) => {
    const binding = bindingOfFunction(fn, module);
    if (!binding) {
        const passed = fn.parent?.type === "Property" ? fn.parent.parent : fn;
        return (passed.parent?.type === "CallExpression" &&
            passed.parent.callee !== passed) ?
            ", which nothing calls by name"
            : "";
    }
    // another module may call an export
    return (binding.exportNames.length ||
        binding.references.some(({ id }) => id.parent?.type === "CallExpression" && id.parent.callee === id)) ?
        ""
        : ", which nothing calls by name";
};
export const inferredNameOf = (fn) => {
    const parent = fn.parent;
    return (fn.id ? fn.id.name
        : parent?.type === "VariableDeclarator" && parent.id.type === "Identifier" ?
            parent.id.name
            : (parent?.type === "Property" &&
                !parent.computed &&
                parent.key.type === "Identifier") ?
                parent.key.name
                : "");
};
const unaryOperators = {
    "-": value => -value,
    "+": value => +value,
    "~": value => ~value
};
const binaryOperators = {
    // eslint-disable-next-line eqeqeq
    "==": (l, r) => l == r,
    // eslint-disable-next-line eqeqeq
    "!=": (l, r) => l != r,
    "<": (l, r) => l < r,
    "<=": (l, r) => l <= r,
    ">": (l, r) => l > r,
    ">=": (l, r) => l >= r,
    "+": (l, r) => l + r,
    "-": (l, r) => l - r,
    "*": (l, r) => l * r,
    "/": (l, r) => l / r,
    "%": (l, r) => l % r,
    "**": (l, r) => l ** r,
    "|": (l, r) => l | r,
    "&": (l, r) => l & r,
    "^": (l, r) => l ^ r,
    "<<": (l, r) => l << r,
    ">>": (l, r) => l >> r,
    ">>>": (l, r) => l >>> r
};
const unsupportedDescriptions = {
    AssignmentExpression: "an assignment",
    UpdateExpression: "an update",
    AwaitExpression: "`await`",
    YieldExpression: "`yield`",
    ThisExpression: "`this`",
    Super: "`super`",
    ImportExpression: "a dynamic import",
    MetaProperty: "`import.meta`",
    JSXElement: "JSX",
    JSXFragment: "JSX"
};
