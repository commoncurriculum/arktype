import type { Node } from "oxc-parser";
import { type ModuleGraph } from "./graph.ts";
import { type Interpreter } from "./interpreter.ts";
import type { SourceModule } from "./module.ts";
import { type Binding } from "./scope.ts";
export declare const closedTextOf: (fn: Node & {
    start: number;
    end: number;
}, module: SourceModule, aliasOf?: (binding: Binding) => string | undefined, part?: Node & {
    start: number;
    end: number;
}) => string | undefined;
/** what a narrow of the commonest shape tests and says */
export interface Rejecting {
    data: string;
    test: Node & {
        start: number;
        end: number;
    };
    fails: boolean;
    callee: (Node & {
        start: number;
        end: number;
    }) | undefined;
    message: string;
}
export declare const rejectingOf: (fn: Node, module: SourceModule) => Rejecting | undefined;
export declare class SameEachRun {
    private byFunction;
    private graph;
    private interpreter;
    constructor(graph: ModuleGraph, interpreter: Interpreter);
    of(fn: Node, module: SourceModule): boolean;
    private reads;
    private isSameRead;
    private isSameType;
    private locate;
    private fixedDepthOfBinding;
    private fixedDepthOf;
}
