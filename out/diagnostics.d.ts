import type { Node, Span } from "oxc-parser";
import { DynamicValue } from "./dynamic.ts";
import type { SourceModule } from "./module.ts";
import { type Binding } from "./scope.ts";
export type Rule = "R1" | "R2" | "R3" | "R4" | "parse" | "syntax" | "unsupported" | "copies" | "dropped-narrow";
export interface Diagnostic {
    severity: "error" | "warning";
    rule: Rule;
    file: string;
    start: number;
    end: number;
    line: number;
    column: number;
    message: string;
    reasons: string[];
    hint: string | undefined;
}
export declare const renderDiagnostic: (diagnostic: Diagnostic) => string;
export declare const reasonsOf: (e: unknown) => string[];
export declare const labelOf: (module: SourceModule, span: Span) => string;
export declare const paramOf: (rejection: DynamicValue | undefined) => Binding | undefined;
export declare const parameterOf: (node: Node, module: SourceModule) => {
    binding: Binding;
    fn: string;
    isAnnotated: boolean;
} | undefined;
export declare const annotationSnippetOf: (annotation: Node | undefined, module: SourceModule) => string | undefined;
export declare const genericDefinitionOf: (read: Node, module: SourceModule) => string | undefined;
export declare const genericSiteDefinitionOf: (site: Node, param: Binding, module: SourceModule) => string | undefined;
export declare const innermostSnippetOf: (dynamic: DynamicValue, site: Span, module: SourceModule) => string | undefined;
