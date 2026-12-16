type ObjectArg = "object" | "callback" | "RegExp";
export interface PureBuiltin {
    name: string;
    objects?: readonly (ObjectArg | undefined)[];
    objectElements?: true;
    check?: (args: unknown[], self: unknown) => string | undefined;
    writes?: true;
}
export declare const globalsByName: Record<string, unknown>;
export declare const conversionProblem = "converts an object to a primitive, which runs its methods";
export declare const pureBuiltins: Map<Function, PureBuiltin>;
export declare const pureConstructors: Map<Function, PureBuiltin>;
export type MethodReceiverKind = "string" | "number" | "array" | "date";
export declare const methodsByReceiverKind: Record<MethodReceiverKind, Record<string, Function>>;
export declare const isArkValue: (value: unknown) => boolean;
export type PlainContainer = Record<PropertyKey, unknown> | unknown[];
export declare const isPlainContainer: (value: unknown) => value is PlainContainer;
export declare const intrinsics: Set<unknown>;
export {};
