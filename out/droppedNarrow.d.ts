import { BaseRoot, type BaseScope } from "arktype/schema";
import type { Node, ObjectProperty, Span } from "oxc-parser";
import type { Diagnostic, Rule } from "./diagnostics.ts";
import type { SiteState } from "./interpreter.ts";
import type { SourceModule } from "./module.ts";
export type DroppedNarrowOp = '"..."' | ".merge()" | ".pick()" | ".omit()" | ".partial()" | ".required()" | ".map()";
export interface SpreadSource {
    property: ObjectProperty;
    valueNode: Node;
    module: SourceModule;
}
export interface DroppedNarrow {
    op: DroppedNarrowOp;
    node: Node;
    operand: Node | string;
    module: SourceModule;
    operatorNode?: Node | undefined;
    targetRoot?: BaseRoot | undefined;
    pending?: {
        scope: BaseScope;
        def: unknown;
        shadowed?: ReadonlySet<string> | undefined;
    };
    pendingString?: {
        scope: BaseScope;
        expr: string;
        shadowed?: ReadonlySet<string> | undefined;
    };
}
export declare const writeDroppedNarrowMessage: (operand: string, op: DroppedNarrowOp) => string;
export interface RecordDroppedNarrowsInput {
    fn: Function;
    receiver: unknown;
    args: unknown[];
    result: unknown;
    node: Node;
    module: SourceModule;
    site: SiteState;
    spreadsByObject: WeakMap<object, SpreadSource>;
    stringPropsByObject: WeakMap<object, Map<PropertyKey, SpreadSource>>;
}
export declare const recordDroppedNarrows: ({ fn, receiver, args, result, node, module, site, spreadsByObject, stringPropsByObject }: RecordDroppedNarrowsInput) => void;
export declare const isDropNarrowSuppressed: (module: SourceModule, span: Span, operatorNode?: Node, operandNode?: Node) => boolean;
export type CreateDiagnostic = (module: SourceModule, span: Span, rule: Rule, message: string, reasons?: string[], hint?: string | false, severity?: Diagnostic["severity"]) => Diagnostic;
export declare const resolveDroppedNarrowDiagnostics: (state: SiteState, module: SourceModule, createDiagnostic: CreateDiagnostic) => Diagnostic[];
