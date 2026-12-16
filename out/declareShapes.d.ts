import type * as ts from "typescript";
import type { TypeScript } from "./declare.ts";
export interface ShapeNames {
    referenceTo: (t: ts.Type) => string | undefined;
    printHeld: (t: ts.Type, key: string) => string | undefined;
    isMissing: (t: ts.Type) => boolean;
}
export interface Declared {
    node: ts.TypeNode;
    type: ts.Type;
    key: string;
    source: ts.SourceFile;
    isAnyElided?: boolean | undefined;
}
type SignatureNode = ts.FunctionTypeNode | ts.MethodSignature | ts.CallSignatureDeclaration;
type ReferenceNode = ts.TypeReferenceNode | ts.ImportTypeNode;
export declare class ShapeReferences {
    ts: TypeScript;
    checker: ts.TypeChecker;
    program: ts.Program;
    names: ShapeNames;
    resolveModule: ModuleResolver;
    keywordFlags: Record<number, number | undefined>;
    modulesBySpecifier: Map<string, ts.Symbol | undefined>;
    symbolsByNode: WeakMap<ts.Node, ts.Symbol | undefined>;
    byNode: Map<ts.Node, string>;
    unnamedCycles: ts.Node[];
    isAnyElided: boolean;
    source: ts.SourceFile | undefined;
    key: string;
    constructor(ts: TypeScript, program: ts.Program, names: ShapeNames, resolveModule?: ModuleResolver);
    in({ node, type, key, source, isAnyElided }: Declared): Map<ts.Node, string>;
    mayBeElided(node: ts.Node): boolean;
    pair(node: ts.TypeNode, t: ts.Type): void;
    isReadonlyOperator(node: ts.TypeNode): node is ts.TypeOperatorNode;
    isStructure(node: ts.TypeNode): boolean;
    pairReference(node: ReferenceNode, t: ts.Type): void;
    argumentsOf(node: ReferenceNode, t: ts.Type): readonly ts.Type[] | undefined;
    symbolOf(node: ReferenceNode): ts.Symbol | undefined;
    resolved(symbol: ts.Symbol): ts.Symbol;
    entityNamesOf(name: ts.EntityName): string[];
    moduleOf(specifier: string): ts.Symbol | undefined;
    pairTuple(node: ts.TupleTypeNode, t: ts.Type): void;
    pairOptional(node: ts.TypeNode, t: ts.Type): void;
    pairLiteral(node: ts.TypeLiteralNode, t: ts.Type): void;
    pairSignature(node: SignatureNode, signature: ts.Signature): void;
    pairMembers(nodes: readonly ts.TypeNode[], types: readonly ts.Type[]): void;
    pairFlattened(node: ReferenceNode, types: readonly ts.Type[]): void;
    aliasArgumentsIn(symbol: ts.Symbol, types: readonly ts.Type[]): ts.Type[] | undefined;
    isReference(t: ts.Type): t is ts.TypeReference;
    referencedBy(node: ReferenceNode, types: readonly ts.Type[]): ts.Type[];
    mayDeclare(node: ts.TypeNode, t: ts.Type, depth: number): boolean;
}
export type ModuleResolver = (specifier: string, source: ts.SourceFile) => ts.Symbol | undefined;
export declare const isElidedNode: (ts: TypeScript, node: ts.Node) => boolean;
export {};
