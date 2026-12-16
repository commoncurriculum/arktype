import { type SourceMap } from "magic-string";
import type { Node, Span } from "oxc-parser";
export interface LinkedSite {
    source: string;
    code: string;
}
export interface LinkedBundle {
    sites: Record<string, LinkedCode>;
    modules: Record<string, string>;
    unexposed: number;
}
export interface LinkedCode {
    code: string;
    map: SourceMap | undefined;
}
export interface LinkOptions {
    exposesAllows?: boolean | undefined;
    exposesCheck?: boolean | undefined;
    isOneChunk?: boolean;
    sharesChecks?: boolean;
    sharesCreators?: boolean;
    sharesUnits?: boolean;
}
export declare const linkBundle: (sites: Record<string, LinkedSite>, modules: Record<string, string>, { exposesAllows, exposesCheck, isOneChunk, sharesChecks, sharesCreators, sharesUnits }?: LinkOptions) => LinkedBundle | undefined;
export declare const virtualSource: RegExp;
export declare const renamedOf: (codes: Record<string, string>, original: Record<string, string>) => Record<string, string> | undefined;
export declare const pureAnnotationOf: (source: string, call: Span) => string | undefined;
export declare const statementOf: (node: Node) => Node;
export declare const prefixOf: (source: string, id: string) => string;
type WrittenPrototypeTarget = {
    code: string;
    modules: Record<string, string>;
};
export declare const unwrapSingleValidatorPrototype: (written: Record<string, WrittenPrototypeTarget>) => void;
export {};
