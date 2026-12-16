import { type IdentifierReference, type JSXIdentifier, type Node, type Program } from "oxc-parser";
export type BindingKind = "import" | "const" | "let" | "var" | "function" | "class" | "enum" | "member" | "namespace" | "param" | "catch";
export interface Binding {
    name: string;
    kind: BindingKind;
    id: Node;
    declaration: Node;
    scope: Scope;
    references: Reference[];
    writes: Node[];
    exportNames: string[];
    isAmbient: boolean;
}
export interface Reference {
    id: IdentifierReference | JSXIdentifier;
    binding: Binding | undefined;
    isWrite: boolean;
}
export interface Scope {
    node: Node;
    parent: Scope | undefined;
    bindings: Record<string, Binding>;
    unresolved: Reference[];
}
type ExportEntry = {
    kind: "binding";
    binding: Binding;
} | {
    kind: "reexport";
    specifier: string;
    name: string;
} | {
    kind: "namespace";
    specifier: string;
} | {
    kind: "expression";
    node: Node;
};
export declare class ModuleScopes {
    root: Scope;
    references: Reference[];
    byId: Map<Node, Reference>;
    bindingsById: Map<Node, Binding>;
    byNode: Map<Node, Scope>;
    exportsByName: Record<string, ExportEntry>;
    starExports: string[];
    private scope;
    private pendingExports;
    isCommonJs: boolean;
    constructor(program: Program);
    private readCommonJs;
    private reexportDefinedBy;
    private visit;
    private visitChildren;
    private visitAll;
    private visitFunction;
    private visitClass;
    private visitProperty;
    private visitVariables;
    private visitExport;
    private visitTarget;
    private visitJsxName;
    private bindPattern;
    private bind;
    private bindName;
    private reference;
    bindingIn(node: Node | undefined, name: string): Binding | undefined;
    private inScope;
    private close;
    private functionScope;
}
export declare const typeKeys: {
    readonly typeAnnotation: 1;
    readonly typeParameters: 1;
    readonly typeArguments: 1;
    readonly returnType: 1;
    readonly superTypeArguments: 1;
    readonly implements: 1;
};
export declare const unwrapExpression: (node: Node) => Node;
export declare const transpiledEnumOf: (call: Node) => {
    param: string;
    members: [name: string, value: Node, isNumber: boolean][];
    seed: Node | undefined;
} | undefined;
export declare const isOwnEnumSeed: (seed: Node, scopes: ModuleScopes) => boolean;
export declare const unwrapChain: (node: Node) => Node;
export declare const operatorOf: (node: Node) => [operand: Node, operator: Node | undefined];
export declare const isWriteTarget: (node: Node) => boolean;
export declare const walk: (node: Node, visit: (node: Node) => boolean) => void;
export declare const loadedSourceOf: (node: Node) => Node | undefined;
export declare const propertyKeyOf: (property: {
    key: Node;
    computed: boolean;
}) => string | undefined;
export declare const exportNameOf: (node: Node) => string;
export declare const declaredIds: (declaration: Node) => Node[];
export declare const idsOf: (pattern: Node) => Node[];
export declare const isMemberRead: (node: Node, root: Node) => boolean;
export declare const runsOnceAtLoad: (call: Node) => boolean;
export declare const loadedSpecifierOf: (node: Node) => unknown;
export declare const isDiscarded: (node: Node) => boolean;
export {};
