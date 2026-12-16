import type { PrecompilePluginOptions, RenderedDiagnostics } from "./driver.ts";
export declare const isProgramUnit: (id: string) => boolean;
export interface ProgramAnswer extends RenderedDiagnostics {
    sourceHash: string;
    code: string | undefined;
    files: string[];
    imports: Record<string, string | null>;
}
interface ProgramDone {
    refused: string | undefined;
    warnings: string[];
}
export declare const answerFileOf: (dir: string, id: string) => string;
export declare const doneFileOf: (dir: string) => string;
export interface ReadProgramDir extends Pick<ProgramDone, "refused"> {
    dir: string;
}
export declare const programOf: (root: string, opts: PrecompilePluginOptions) => ReadProgramDir;
export declare const isProgramRead: () => boolean;
export interface NextConfigLike {
    pageExtensions?: unknown;
    turbopack?: {
        rules?: Record<string, unknown>;
        resolveAlias?: unknown;
    };
    experimental?: {
        swcPlugins?: unknown;
    };
}
export declare const nextConfigReadOf: (config: NextConfigLike, isOwnLoader: (loader: string) => boolean) => {
    problem: string;
} | {
    options: PrecompilePluginOptions;
};
export declare const programAnswerOf: ({ dir }: ReadProgramDir, id: string) => ProgramAnswer | undefined;
export declare const isArkFile: (id: string) => boolean;
export declare const isSourceRead: (answer: ProgramAnswer, source: string) => boolean;
export declare const isInProgram: ({ dir }: ReadProgramDir, id: string) => boolean;
export declare const resolvedOptionsOf: (set: PrecompilePluginOptions, production: boolean) => PrecompilePluginOptions;
export declare const readsWith: (opts: PrecompilePluginOptions) => boolean;
export declare const readProjectWith: (root: string, config: NextConfigLike, given?: PrecompilePluginOptions) => Promise<{
    refused: string | undefined;
    warnings: string[];
    opts: PrecompilePluginOptions;
}>;
export {};
