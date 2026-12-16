import { type Comment, type Node, type ParseResult, type ParserOptions, type Program, type Span } from "oxc-parser";
import { ModuleScopes } from "./scope.ts";
export declare const allowDropNarrowMarker = "@ark-allow-drop-narrow";
export interface DropNarrowSuppressions {
    nodes: Node[];
    leadingLines: Set<number>;
    trailingLines: Set<number>;
}
export declare class SourceModule {
    id: string;
    path: string;
    source: string;
    program: Program;
    scopes: ModuleScopes;
    parseErrors: string[];
    islands: Node[];
    strayMarkers: Comment[];
    strategyMarks: StrategyMark[];
    strayStrategyMarkers: Comment[];
    allowDropNarrows: DropNarrowSuppressions;
    private lineStarts;
    private mappings;
    constructor(id: string, source: string, path: string, mappings?: string);
    lineAndColumnOf(offset: number): [line: number, column: number];
    positionOf(span: Span): string;
    textOf(span: Span): string;
    snippetOf(span: Span): string;
}
export declare const parseModule: (id: string, source: string) => ParseResult;
export declare const parseCode: (id: string, source: string, options: ParserOptions) => ParseResult;
type Lang = "js" | "jsx" | "ts" | "tsx";
export declare const langOf: (id: string) => Lang;
export interface StrategyMark {
    node: Node;
    name: string;
    comment: Comment;
}
export {};
