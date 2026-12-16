import type { DroppedReportKeys, Fn } from "arktype/util";
import type { ArrowFunctionExpression, Function, Node, ParamPattern } from "oxc-parser";
type FunctionNode = Function | ArrowFunctionExpression;
declare const transparentKinds: {
    readonly TSAsExpression: 1;
    readonly TSSatisfiesExpression: 1;
    readonly TSTypeAssertion: 1;
    readonly TSNonNullExpression: 1;
    readonly TSInstantiationExpression: 1;
};
type TransparentNode = Extract<Node, {
    type: keyof typeof transparentKinds;
}>;
export declare const isTransparent: (node: Node) => node is TransparentNode;
export declare const runtimeParamsOf: (fn: {
    params: ParamPattern[];
}) => ParamPattern[];
export declare const isNode: (value: unknown) => value is Node;
export declare const readsOnlyItsArgument: (fn: FunctionNode) => boolean;
export declare const returnsItsReports: (fn: FunctionNode) => boolean;
/**
 * whether what it returns of data it passes is the same with no ctx: it reads
 * none, or reads its own only to return a report, which no data passing makes
 */
export declare const passesWithoutCtx: (fn: FunctionNode) => boolean;
/** what a narrow of the commonest shape tests of its data, and says */
export interface RejectingParts {
    data: Node & {
        name: string;
        start: number;
        end: number;
    };
    test: Node & {
        start: number;
        end: number;
    };
    message: Node & {
        start: number;
        end: number;
    };
    fails: boolean;
}
export declare const rejectingPartsOf: (fn: Node) => RejectingParts | undefined;
/**
 * the keys a narrow or morph passes ctx.reject() or ctx.error() as an object
 * literal that a standalone validator's error leaves out
 */
export declare const droppedReportKeysOf: (fn: FunctionNode) => DroppedReportKeys | undefined;
export type FunctionProofSets = {
    readsOnlyData: WeakSet<Fn>;
    returnsReports: WeakSet<Fn>;
    testsOrRejects: WeakSet<Fn>;
    dropsReportKeys: WeakMap<globalThis.Function, DroppedReportKeys>;
};
/** notes what a function a build wouldn't run can read, as it's created */
export declare const proveFunction: (fn: Fn, node: FunctionNode, isStandalone: boolean, sets: FunctionProofSets) => void;
export {};
