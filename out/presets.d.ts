import type { PrecompileOptions } from "./precompile.ts";
export type Preset = "fastest" | "smallest" | "introspectable";
export declare const presets: Record<Preset, PrecompileOptions>;
export declare const productionDefaults: {
    readonly freeze: false;
    readonly creationChecks: "none";
    readonly config: false;
};
export interface Environment {
    production: boolean;
    testing: boolean;
    serving?: boolean;
    esm?: boolean | undefined;
    browser?: boolean | undefined;
}
export declare const withEnvironment: <opts extends PrecompileOptions>(opts: opts, { production, testing, serving, esm }: Environment) => opts;
export declare const isProductionEnv: () => boolean;
export declare const withPreset: (opts: PrecompileOptions) => PrecompileOptions;
export declare const definedOf: <o extends PrecompileOptions>(o: o) => o;
