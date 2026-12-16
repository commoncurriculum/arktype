import { type SourceMap } from "magic-string";
import { SourceModule } from "./module.ts";
export interface FlatBundle {
    sites: Record<string, FlatSite>;
    modules: Record<string, string>;
    replaced: string[];
    rewrite: (id: string, code: string, modules: Record<string, string>) => RewrittenSite | undefined;
}
export interface FlatSite {
    code: string;
    map: SourceMap | undefined;
}
export interface RewrittenSite extends FlatSite {
    modules: Record<string, string>;
}
export interface FlatProgram {
    modules: Iterable<SourceModule>;
    entries: Iterable<string>;
    resolve: (specifier: string, importer: string) => string | undefined;
}
export declare const flattenBundle: (sites: Record<string, string>, modules: Record<string, string>, program: FlatProgram, whereSmaller?: boolean) => FlatBundle | undefined;
export declare const readsReplaced: (modules: ReadonlyMap<string, SourceModule>, program: Pick<FlatProgram, "entries" | "resolve">, replaced: readonly string[]) => boolean;
