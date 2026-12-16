import { type BaseRoot } from "arktype/schema";
import { ParseError } from "arktype/util";
import { type DefaultCheck, type StandaloneIntrospection, type ScopeAlias } from "arktype/internal/standalone.ts";
import type { Node } from "oxc-parser";
import { type DroppedNarrow } from "./droppedNarrow.ts";
import { DynamicValue } from "./dynamic.ts";
import { type FunctionNode, type ImportTarget, type ModuleGraph } from "./graph.ts";
import type { SourceModule } from "./module.ts";
import { type Binding } from "./scope.ts";
export interface InterpreterOptions {
    runtime?: "arktype" | undefined;
    droppedNarrow?: boolean | undefined;
}
type InputRoot = {
    kind: "export";
    file: string;
    name: string;
    importer?: SourceModule | undefined;
} | {
    kind: "binding";
    module: SourceModule;
    binding: Binding;
};
export interface Read {
    root: InputRoot;
    path: PropertyKey[];
    value: unknown;
}
export interface Trace {
    reads: Read[];
    helpers: [FunctionNode, SourceModule][];
    exportedFunctions: Read[];
    readFirst: [binding: Binding, module: SourceModule, reader: string][];
    declared: [value: unknown, declaration: Declaration][];
    holders: Holder[];
}
export type Holder = [
    module: SourceModule,
    holder: Binding | string,
    depth: number
];
interface Environment {
    valuesByBinding: Map<Binding, unknown>;
    read: Set<Binding>;
    parent: Environment | undefined;
}
interface Closure {
    node: FunctionNode;
    module: SourceModule;
    env: Environment | undefined;
    name: string;
}
export interface StandIn {
    kind: "function" | "class" | "opaque";
    module: SourceModule;
    node: Node;
    closure: Closure | undefined;
    dynamic: DynamicValue | undefined;
    arity: number | undefined;
    effect: Node | undefined;
    call: Call | undefined;
    indirectCall: Call | undefined;
}
interface Call {
    standIn: StandIn;
    isDirect: boolean;
}
type Reached = DefaultCheck | ScopeAlias | Call | StandIn;
export declare const hookCallReason = "calls a hook, whose result is known only as a component renders";
export declare const isCall: (reached: Reached) => reached is Call;
export declare const isDefaultCheck: (reached: Reached) => reached is DefaultCheck;
interface Declaration {
    modules: SourceModule[];
    compares: boolean;
    checks: boolean;
}
export interface SiteState {
    node: Node;
    module: SourceModule;
    trace: Trace;
    readsByValue: Map<unknown, Node[]>;
    calls: [
        node: Node,
        value: unknown,
        helper: FunctionNode,
        declaring: SourceModule
    ][];
    unavailableReads: Node[];
    holes: unknown[];
    interpreted: Set<Node>;
    requests: [Node, SourceModule][];
    arktypeArguments: unknown[];
    reached: Reached[];
    roots: BaseRoot[];
    droppedNarrows: DroppedNarrow[];
    introspection: Pick<StandaloneIntrospection, "member" | "type" | "thrown"> | undefined;
    value: unknown;
    error: DynamicValue | ParseError | undefined;
    isEvaluated: boolean;
    readsLiterals: boolean;
}
export declare const createSiteState: (node: Node, module: SourceModule, { readsLiterals }?: {
    readsLiterals?: boolean;
}) => SiteState;
export interface Context {
    module: SourceModule;
    env: Environment | undefined;
    trace: Trace;
    site: SiteState | undefined;
    origin: {
        module: SourceModule;
        node: Node;
    } | undefined;
    depth: number;
}
interface Evaluated {
    value: unknown;
    trace: Trace;
    error?: unknown;
    declaration?: Declaration;
}
export declare class ModuleNamespace {
    module: SourceModule;
    constructor(module: SourceModule);
}
export declare class Interpreter {
    private graph;
    private opts;
    sitesByNode: Map<Node, SiteState>;
    standIns: WeakMap<object, StandIn>;
    private methodsByValue;
    parseErrorSites: WeakMap<ParseError, SiteState>;
    private checksByOwner;
    private reachedByEntry;
    private aliasesByScope;
    definitionsByScope: WeakMap<object, unknown>;
    sourcesBySymbol: Map<symbol, [Node, SourceModule]>;
    private standInsByNode;
    private namedPlaces;
    private symbolsByNode;
    private configurationsByNode;
    private valuesByBinding;
    private valuesByNode;
    private spreadsByObject;
    private stringPropsByObject;
    private declaredDynamics;
    private dynamicFree;
    private opaqueByDynamic;
    private validators;
    private arkObjects;
    private opaqueStandInsByValue;
    private sitesByValue;
    private admitted;
    standInsByName: Map<string, StandIn>;
    private activeCall;
    private looseTrace;
    private defaultCtx;
    private registerSites;
    private importsCodecs;
    private importsGraph;
    private importsPatterns;
    constructor(graph: ModuleGraph, opts?: InterpreterOptions, registerSites?: (module: SourceModule) => unknown, importsCodecs?: (module: SourceModule) => boolean, importsGraph?: (module: SourceModule) => boolean, importsPatterns?: (module: SourceModule) => boolean);
    holesIn(value: unknown, holes?: Set<unknown>, seen?: Set<unknown>): Set<unknown>;
    sourceOf(hole: unknown): [Node, SourceModule] | undefined;
    withActive<t>(run: () => t): t;
    evaluateSite(site: SiteState): SiteState;
    calledDefining(value: unknown, standIn: StandIn): boolean;
    sitesDefining(value: unknown): SiteState[];
    private evaluate;
    private recordRead;
    private isPassable;
    private evaluateNode;
    private spreadItemsOf;
    private evaluateTemplate;
    private evaluateObject;
    private overwriteProblem;
    private evaluateUnary;
    private evaluateBinary;
    private reject;
    private coercion;
    private evaluateReference;
    private isReadThrough;
    private keyOf;
    private consume;
    private readIdentifier;
    private readBinding;
    private unreadableBindingOf;
    valueOfBinding(binding: Binding, module: SourceModule): unknown;
    private readImport;
    exportValue(target: Extract<ImportTarget, {
        kind: "binding" | "expression";
    }>): Evaluated;
    private writtenBefore;
    private writtenIn;
    evaluatedOf(key: Binding | Node): Evaluated | undefined;
    private writtenThroughThis;
    private methodsOf;
    private writtenProblemOf;
    private bindingValue;
    private markDeclared;
    checksAtCreation(site: SiteState): boolean;
    private declarationOf;
    modulesDeclaring(value: unknown, trace: Trace): SourceModule[];
    forget(modules: ReadonlySet<SourceModule>): void;
    private checksHolesOf;
    isCheckedAtCreation(value: unknown, trace: Trace): boolean;
    private checksHole;
    isOwnHole(read: Node, value: unknown, module: SourceModule): boolean;
    private nodeValue;
    private declaredValue;
    private evaluateEnum;
    private destructure;
    private readMember;
    private readArkMember;
    private readNamespaceMember;
    private notOwnData;
    private evaluateCall;
    private transpiledEnumOf;
    private calleeOf;
    private calleeKindOf;
    private call;
    configurationOf(call: Node, received: unknown, ctx?: Context): unknown;
    private callNative;
    private isNaming;
    private conversionOf;
    private encodes;
    private projects;
    private claimParseError;
    private thrown;
    private reducesPatterns;
    private callArktype;
    private deferDefaultCheck;
    private reached;
    private passesAtBuild;
    private testDefault;
    private holdsStandIn;
    private opaqueStandInOf;
    private toArktype;
    private interpretCall;
    private holdsFunctionOf;
    private dynamicIn;
    private declareUnset;
    private evaluateNew;
    private holeNameOf;
    private placeAmongNamed;
    private functionStandIn;
    traceOf<t>(f: () => t): [result: t, trace: Trace];
    private markCalled;
    checkedAsSchema(site: SiteState, standIn: StandIn): boolean;
    calledIn(site: SiteState, value: unknown, isDirect?: boolean): boolean;
    private callStandIn;
    private notStaticHelper;
    private calledAtDefinition;
    private classStandIn;
    private opaqueStandIn;
    private static createStandInProxy;
    private admit;
    private unstableIn;
    nameOf(standIn: StandIn): string | undefined;
    labelOf(standIn: StandIn): string;
    private refuse;
}
export declare const isDynamic: (value: unknown) => value is DynamicValue;
export declare const changeableDepthOf: (value: unknown, seen?: Set<object>) => number;
export declare const findDynamic: (value: unknown, isWanted?: (dynamic: DynamicValue) => boolean, seen?: Set<unknown>) => DynamicValue | undefined;
export declare const holderLabelOf: (module: SourceModule, holder: Binding | string) => string;
export declare const runsBeforeBody: (node: Node, module: SourceModule) => boolean;
export declare const isRunAtLoad: (node: Node, module: SourceModule) => boolean;
export declare const initOf: (binding: Binding) => Node | undefined;
export declare const isDeclaredAs: (binding: Binding, source: Node | undefined) => boolean;
export declare const isLoop: (node: Node) => boolean;
export declare const inferredNameOf: (fn: FunctionNode) => string;
export {};
