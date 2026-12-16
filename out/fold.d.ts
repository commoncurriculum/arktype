import type { Configured, FactoryParam, HoleCells, StandaloneExport, StandaloneModules } from "arktype/internal/standalone.ts";
import type MagicString from "magic-string";
import type { Node, Span } from "oxc-parser";
import type { SourceModule } from "./module.ts";
import { type Binding } from "./scope.ts";
import { type Reference, type Site } from "./sites.ts";
import type { PassedRead, RuntimeModule } from "./usage.ts";
type FactoryImport = [specifier: string, name: string, local: string];
export interface PlannedSites {
    namesBySite: Map<Site, string>;
    factoriesBySite: Map<Site, SiteFactory>;
    exportsByName: Record<string, StandaloneExport>;
    folded: Site[];
}
export interface SiteFactory {
    params: FactoryParam[];
    spans: Reference[];
    repeats: [span: Reference, spanIndex: number][];
    inputs: string[];
    inert: string[];
    bindings: [input: string, binding: Binding][];
    readsMembers: string[];
    holdsCells: boolean;
    cellInputs: string[];
    imports: FactoryImport[];
}
export declare const heldModule = "const held = (validator, ...inputs) => {\n\tif (inputs.includes(undefined)) throw new Error(\"A precompiled validator reads a value that isn't set\")\n\treturn validator\n}\n\nexport { held }\n";
export declare const emptyFactory: () => SiteFactory;
export interface Folding {
    module: SourceModule;
    s: MagicString;
    prefix: string;
    validators: StandaloneModules;
    specifier: string;
    configured: Configured;
    modules: Record<string, string>;
    imports: Record<string, Record<string, string>>;
    inputImports: Record<string, Record<string, string>>;
    imported: Set<string>;
    checking: Set<string>;
    kept: Span[];
    passed: Binding[];
    read: Binding[];
    readsPassedBy?: (exported: string, position: number) => PassedRead;
    fixedAt: number;
    cells: HoleCells | undefined;
}
export declare const unplan: (plan: PlannedSites, site: Site) => void;
export declare const planFactory: (plan: PlannedSites, site: Site, factory: SiteFactory, tablesByValue: Map<unknown, number>) => void;
export declare const importFolded: (site: Site | undefined, exported: string, local: string, created: readonly string[] | undefined, { validators, specifier, configured, modules, imports, prefix }: Folding) => void;
export declare const bakeAt: (s: MagicString, module: SourceModule, read: Node, bake: string) => void;
export declare const spliceSite: (s: MagicString, site: Span, spans: readonly Span[], inputs: string[], opener: string, closer: string, wrappers?: readonly [opener: string, closer: string][]) => void;
export declare const receive: (factory: SiteFactory, passedAs: PassedInput, param: FactoryParam) => void;
export interface PassedInput {
    expression: string;
    label: string;
    binding?: Binding;
    imported?: FactoryImport;
}
export declare const runtimeModuleOf: (module: SourceModule, folded: Site[], kept: Span[], read: Binding[], inputs: Record<string, string[]>, factories: ReadonlyMap<Site, SiteFactory>) => RuntimeModule;
export declare const reacherOf: (modules: Record<string, string>) => ((code: string) => Record<string, string>);
export {};
