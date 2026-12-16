import { type BaseRoot } from "arktype/schema";
import { type ParseError } from "arktype/util";
import { type DefaultCheck, type Foldable, type ScopeAlias, type StandaloneIntrospection } from "arktype/internal/standalone.ts";
import type { Node, Span } from "oxc-parser";
import { DynamicValue } from "./dynamic.ts";
import { type ArkExportName, type FunctionNode, type ModuleGraph, type StandInKind } from "./graph.ts";
import { type Interpreter, type SiteState, type StandIn } from "./interpreter.ts";
import type { SourceModule } from "./module.ts";
import { type Binding, type Reference as BindingReference } from "./scope.ts";
export interface SiteCandidate {
    kind: SiteKind;
    root: Node;
    fn: FunctionNode | undefined;
    state: SiteState;
    fallbacks: Node[];
    ends: Node[];
    callee?: [FunctionNode, SourceModule];
    isSite?: boolean;
}
export interface SiteRead {
    reference: BindingReference;
    kind: SiteKind;
    root: Node;
    candidate: SiteCandidate | undefined;
}
export declare const findSites: (module: SourceModule, graph: ModuleGraph, foldsIntrospection: boolean) => SiteRead[];
export declare const filterSites: (reads: SiteRead[], module: SourceModule, interpreter: Interpreter) => SiteCandidate[];
export type SiteKind = ArkExportName | "reference";
export interface Site {
    kind: SiteKind;
    start: number;
    end: number;
    line: number;
    column: number;
    status: "accepted" | "rejected" | "island";
    reasons: string[];
    value: unknown;
    roots: BaseRoot[];
    parseError: ParseError | undefined;
    arktypeArguments: unknown[];
    holes: Hole[];
    called: Hole[];
    calls: StandIn[];
    checks: boolean;
    inputs: Input[];
    helpers: Helper[];
    references: Reference[];
    definition: Node | undefined;
    defaultChecks: DefaultCheck[];
    aliases: ScopeAlias[];
    progress: [at: number, name: string] | undefined;
    declarationStart: number | undefined;
    deferred: boolean;
    initializes: boolean;
    introspection: Pick<StandaloneIntrospection, "member" | "type" | "thrown"> | undefined;
    unavailableRead: string | undefined;
    strategy?: string | undefined;
}
export interface Hole {
    file: string;
    start: number;
    end: number;
    value: unknown;
    kind: "function" | "class" | "symbol" | "opaque";
    isCalledAtDefinition: boolean;
}
export interface Reference {
    start: number;
    end: number;
    value: unknown;
    fixedBy: Binding | undefined;
    isOwnHole: boolean;
    isInert: boolean;
    isCreated: boolean;
    mustRun: boolean;
    binding: Binding | undefined;
    isOneValue: boolean;
    isShorthand: boolean;
}
export interface Input {
    kind: "import" | "local";
    file: string | undefined;
    name: string;
    path: PropertyKey[];
    value: unknown;
}
export interface Helper {
    file: string;
    name: string;
    start: number;
    end: number;
}
export declare const siteNameOf: (site: Site) => string;
export declare const rangeOf: (span: Span) => string;
export declare const rangesOf: (sites: Site[]) => Map<string, Site>;
export declare const isWithin: (node: Node, ranges: Set<string>) => boolean;
export declare const isFoldable: (value: unknown) => value is Foldable;
export declare const createdBy: (site: Site) => Foldable | undefined;
export declare const exportedRootsOf: (value: unknown) => BaseRoot[];
export declare const rootsIn: (value: unknown) => BaseRoot[];
export declare const arkObjectsIn: (value: unknown, result?: Set<unknown>) => Set<unknown>;
export declare const standInKindOf: (value: unknown) => StandInKind | undefined;
export declare const heldStandInOf: (value: unknown, seen?: Set<unknown>) => StandInKind | undefined;
export declare const thunksIn: (value: unknown, thunks?: unknown[], seen?: Set<unknown>) => unknown[];
export declare const holdsValidate: (value: unknown, fn: unknown, seen?: Set<unknown>) => boolean;
export declare const refuse: (site: Site, reasons: string[]) => Site;
export declare const refuseDynamic: (site: Site, dynamic: DynamicValue) => Site;
export declare const rejectionOf: (state: SiteState) => DynamicValue | undefined;
export declare const textOfInput: (input: Input) => string;
export declare const isCoveredBy: (input: Input, existing: Input) => boolean;
export declare const keyedMethodOf: (site: Site) => string | undefined;
export declare const methodMembers: readonly ["traverse", "from", "toString"];
export declare const isFolded: (candidate: SiteCandidate, candidates: SiteCandidate[], interpreter: Interpreter) => boolean;
export declare const isHeld: (hole: unknown, site: SiteState, interpreter: Interpreter) => boolean;
export declare const holdsHole: (value: unknown, hole: unknown) => boolean;
