import { type NativeChecker, type OpenedDeclarationProject, type SolutionReferences, type VirtualDeclarations } from "./declare.ts";
export declare const installedNativeChecker: (cwd: string) => NativeChecker | undefined;
export declare const writeNoNativeMessage: (checker: NativeChecker) => string;
export interface DiscoveredNativeProjects {
    ordered: string[];
    diagnostics: string[];
    errors: number;
}
export declare const discoverNativeProjects: (cwd: string, checker: NativeChecker, entry: SolutionReferences) => DiscoveredNativeProjects;
export declare const openNative: (cwd: string, checker: NativeChecker, tsconfig: string | undefined, overlay?: VirtualDeclarations) => OpenedDeclarationProject;
