import type { flatMorph as ArkFlatMorph } from "arktype/util";
export declare const throwError: (message: string) => never;
export declare const isFileError: (e: unknown) => e is Error;
export declare const parseJsonText: (text: string, path: string) => unknown;
export type PackageManifest = {
    name?: string;
    version?: string;
    arkAotVersion?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    ark?: {
        aot?: unknown;
    };
};
export declare const parsePackageManifest: (text: string, path: string) => PackageManifest;
export declare const hasOwn: (o: object, k: PropertyKey) => boolean;
export declare const capitalize: (s: string) => string;
export declare const printable: (data: unknown) => string;
export declare const stringifyPath: (path: readonly PropertyKey[]) => string;
export declare const editsBetween: (a: string, b: string) => number;
export declare const flatMorph: typeof ArkFlatMorph;
