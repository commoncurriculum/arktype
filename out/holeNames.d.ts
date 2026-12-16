import type { ArrowFunctionExpression, Class, Function, Node } from "oxc-parser";
/** the name a function's declaration gives it, or "" where arktype calls it */
export declare const declaredNameOf: (node: Function | ArrowFunctionExpression | Class, parent?: Node | null | undefined) => string | undefined;
export declare const namedPlacesOf: <fn>(functions: readonly fn[], startOf: (f: fn) => number, declaredOf: (f: fn) => string | undefined) => Map<fn, number>;
export declare const holeNameOf: (declared: string | undefined, path: string, place: number) => string;
