import type { Node } from "oxc-parser";
import type { SourceModule } from "./module.ts";
export type DynamicCode = "parameter" | "opaque" | "validation" | "callback" | "unsupported";
export declare class DynamicValue {
    module: SourceModule;
    node: Node;
    message: string;
    cause: DynamicValue | undefined;
    isOpaque: boolean;
    code: DynamicCode | undefined;
    constructor(module: SourceModule, node: Node, message: string, cause?: DynamicValue, code?: DynamicCode, isOpaque?: boolean);
    hasCode(code: DynamicCode): boolean;
    asOperand(): DynamicValue;
}
export declare const chainOf: (dynamic: DynamicValue) => string[];
