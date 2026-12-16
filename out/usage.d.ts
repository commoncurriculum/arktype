import type { Node, Program, Span } from "oxc-parser";
import type { SiteFactory } from "./fold.ts";
import { type SourceModule } from "./module.ts";
import { type Binding } from "./scope.ts";
import type { Site } from "./sites.ts";
export type UsedMember = "assert" | "~standard" | "meta" | "methods" | "withContext" | "allows" | "call" | "piped" | "issues" | "summary" | "errors" | "thrown" | "external" | "identity";
export interface RuntimeModule {
    module: SourceModule;
    folded: Span[];
    kept: Span[];
    passed: Binding[];
    inputs: Record<string, string[]>;
    validators: Span[];
    modules: Span[];
    holdsOther: boolean;
    factories: ReadonlyMap<Site, SiteFactory>;
}
export type ReachedModules = {
    modules: readonly SourceModule[];
    resolve: (specifier: string, importer: SourceModule) => SourceModule | undefined;
};
export type ThisReadsOptions = {
    entries?: ReadonlySet<string>;
    exposed?: ReadonlySet<string>;
    resolve?: (specifier: string, importer: SourceModule) => SourceModule | undefined;
};
export interface UsageProgram {
    entries: ReadonlySet<string>;
    exposed: ReadonlySet<string>;
    exposesLoaded?: boolean;
    modules: ReadonlyMap<string, RuntimeModule>;
    resolve: (specifier: string, importer: string) => string | undefined;
    mayUseArktype?: (specifier: string, importer: string) => boolean;
    reached?: () => ReachedModules;
}
export interface ProgramUse {
    used: Set<UsedMember>;
    handedOff: string | undefined;
    errorsTests: ReadonlySet<Node>;
}
export declare const usedMembersOf: (program: UsageProgram) => ProgramUse | string;
export declare const readCallArguments: (call: Extract<Node, {
    type: "CallExpression";
}>, used: Set<UsedMember>) => void;
export declare const readCallResult: (call: Node, module: SourceModule, runtime: RuntimeModule | undefined, errorsTests: ReadonlySet<Node>, used: Set<UsedMember>) => void;
export declare const isDead: (node: Span, runtime: RuntimeModule) => boolean;
export declare const isSpan: (node: Span, span: Span) => boolean;
export declare const unprecompiled: (module: SourceModule) => RuntimeModule;
export type PassedRead = "none" | "off" | "any";
export declare const passedReaderOf: (parse: () => Program) => ((exported: string, position: number) => PassedRead);
export declare const parseValidators: (code: string) => Program;
type KeyReads = {
    keys: Set<string>;
    any: boolean;
};
export type ThisReads = {
    escaped: KeyReads;
    byLiteral: ReadonlyMap<Node, KeyReads>;
    patchesBuiltins: boolean;
};
export declare const mayReadThrough: (key: string, literal: Node, module: SourceModule, reads: ThisReads, isDirectValidator?: boolean) => boolean;
export declare const globalNameOf: (callee: Node, module: SourceModule) => string | undefined;
export declare const thisReadsOf: (modules: Iterable<SourceModule>, options?: ThisReadsOptions) => ThisReads;
export {};
