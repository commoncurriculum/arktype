import type { IntrospectionMember } from "arktype/internal/runtime.ts";
import type { Node, Span } from "oxc-parser";
import { type ModuleGraph } from "./graph.ts";
import { SourceModule } from "./module.ts";
import { type ReachedModules, type RuntimeModule, type UsageProgram, type UsedMember } from "./usage.ts";
export declare const anyKey: unique symbol;
export type Key = string | typeof anyKey;
export interface Held {
    path: readonly Key[];
    of: "type" | "standard";
    quiet?: true;
    unflattened?: true;
}
export declare const validatorHeld: Held;
export interface ReaderSeed {
    runtime: RuntimeModule;
    node: Node;
    held: Held;
    value?: unknown;
}
export type PrunedMember = "assert" | "meta" | "~standard" | "methods" | "withContext";
export declare const prunedMembers: readonly PrunedMember[];
export type ReadStep = "dataflow" | "fields" | "lost";
export interface Reading {
    members: IntrospectionMember[];
    pruned: PrunedMember[];
    used: UsedMember[];
    step: ReadStep;
    reads: string[];
    lost: string[];
    unseen: string[];
    unfollowed: string[];
}
export interface ReaderProgram extends UsageProgram {
    whole: boolean;
    errorsTests?: ReadonlySet<Node>;
    importersBake?: ((module: SourceModule, name: string, value: unknown) => boolean) | undefined;
    equalsBake?: ((value: unknown) => boolean) | undefined;
}
export declare const reachedModulesOf: (program: UsageProgram, graph: ModuleGraph, read: Map<string, SourceModule | null>) => ReachedModules;
export declare const readingsOf: (program: ReaderProgram, graph: ModuleGraph, read: Map<string, SourceModule | null>, seeds: readonly ReaderSeed[]) => Reading[];
export declare const nodeAt: (module: SourceModule, span: Span) => Node | undefined;
