import { type PrecompileHost } from "./host.ts";
export interface Snapshot {
    parent: string | undefined;
    reads: [file: string, hash: string | null][];
    resolutions: [importer: string, specifier: string, target: string | null][];
    asked: [importer: string, specifier: string, target: string | null][];
    tsconfigs: [importer: string, tsconfig: string | null][];
    given: [id: string, given: string][];
}
export declare const emptySnapshot: (parent: string | undefined) => Snapshot;
export declare const hashOf: (text: string) => string;
export declare const fingerprintOfCode: () => string;
export declare const mtimeOf: (file: string) => number;
export declare class AnswerCache {
    dir: string;
    static maxEntries: number;
    static maxVersions: number;
    constructor(cwd: string);
    get(key: string, holds: (snapshot: string) => boolean): unknown;
    set(key: string, answer: unknown, snapshot: string): void;
    delete(key: string): void;
    private snapshots;
    snapshot(id: string): Snapshot | undefined;
    addSnapshot(snapshot: Snapshot): string;
    private read;
    private write;
}
export interface SnapshotCheck {
    (snapshot: string, given: Record<string, string>): boolean;
    mtimes: Record<string, number>;
}
export declare const createSnapshotCheck: (cache: AnswerCache, host: PrecompileHost, resolveInBundler?: (specifier: string, importer: string) => string | undefined) => SnapshotCheck;
