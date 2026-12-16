declare var get0: () => any;
declare var get1: () => any;
declare var get2: () => any;
export { get1 as ArkJson, get2 as PackageArk, get0 as PrecompileOptions };
export declare const cliOptions: {
    allowUnsafe: {
        type: string;
        values: string;
    };
    bakedLimit: {
        type: string;
        values: string;
    };
    checker: {
        type: string;
        values: string;
    };
    conditions: {
        type: string;
        values: string;
    };
    config: {
        type: string;
        values: string;
    };
    creationChecks: {
        type: string;
        values: string;
    };
    cwd: {
        type: string;
        values: string;
    };
    declare: {
        type: string;
        values: string;
    };
    defers: {
        type: string;
        values: string;
    };
    dependencies: {
        type: string;
        values: string;
    };
    droppedNarrow: {
        type: string;
        values: string;
    };
    errors: {
        type: string;
        values: string;
    };
    esm: {
        type: string;
        values: string;
    };
    freeze: {
        type: string;
        values: string;
    };
    inline: {
        type: string;
        values: string;
    };
    jsonInput: {
        type: string;
        values: string;
    };
    lazy: {
        type: string;
        values: string;
    };
    members: {
        type: string;
        values: string;
    };
    mutatesInput: {
        type: string;
        values: string;
    };
    optimize: {
        type: string;
        values: string;
    };
    optimizeErrors: {
        type: string;
        values: string;
    };
    preset: {
        type: string;
        values: string;
    };
    prune: {
        type: string;
        values: string;
    };
    runtime: {
        type: string;
        values: string;
    };
    schemas: {
        type: string;
        values: string;
    };
    shadow: {
        type: string;
        values: string;
    };
    strategies: {
        type: string;
        values: string;
    };
    tsconfig: {
        type: string;
        values: string;
    };
};
export declare const precompileJsonSchema: {
    type: string;
    properties: {
        allowUnsafe: {
            type: string;
            description: string;
        };
        bakedLimit: {
            type: string;
            description: string;
            exclusiveMinimum: number;
        };
        checker: {
            type: string;
            enum: string[];
            description: string;
        };
        conditions: {
            type: string;
            description: string;
            items: {
                type: string;
            };
        };
        config: {
            anyOf: ({
                type: string;
                minLength: number;
                const?: never;
            } | {
                minLength?: never;
                type: string;
                const: boolean;
            })[];
            description: string;
        };
        creationChecks: {
            type: string;
            enum: string[];
            description: string;
        };
        dependencies: {
            type: string;
            description: string;
            additionalProperties: {
                type: string;
                enum: string[];
            };
        };
        droppedNarrow: {
            type: string;
            description: string;
        };
        errors: {
            type: string;
            enum: string[];
            description: string;
        };
        freeze: {
            type: string;
            description: string;
        };
        jsonInput: {
            type: string;
            description: string;
        };
        lazy: {
            type: string;
            description: string;
        };
        members: {
            type: string;
            properties: {
                assert: {
                    type: string;
                    description: string;
                };
                description: {
                    type: string;
                    description: string;
                };
                expression: {
                    type: string;
                    description: string;
                };
                json: {
                    type: string;
                    description: string;
                };
                meta: {
                    type: string;
                    description: string;
                };
                methods: {
                    type: string;
                    description: string;
                };
                toJSON: {
                    type: string;
                    description: string;
                };
                toJsonSchema: {
                    type: string;
                    description: string;
                };
                withContext: {
                    type: string;
                    description: string;
                };
                "~standard": {
                    type: string;
                    description: string;
                };
                "~standard.jsonSchema": {
                    type: string;
                    description: string;
                };
            };
            description: string;
            additionalProperties: boolean;
        };
        mutatesInput: {
            anyOf: ({
                type: string;
                const: string;
            } | {
                const?: never;
                type: string;
            })[];
            description: string;
        };
        optimize: {
            type: string;
            enum: string[];
            description: string;
        };
        optimizeErrors: {
            type: string;
            enum: string[];
            description: string;
        };
        preset: {
            type: string;
            enum: string[];
            description: string;
        };
        prune: {
            type: string;
            description: string;
        };
        runtime: {
            type: string;
            const: string;
            description: string;
        };
        schemas: {
            type: string;
            description: string;
            additionalProperties: {
                type: string;
                minLength: number;
            };
        };
        shadow: {
            type: string;
            description: string;
        };
        strategies: {
            type: string;
            description: string;
            additionalProperties: {
                type: string;
                properties: {
                    optimize: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                };
                description: string;
                additionalProperties: boolean;
            };
        };
        tsconfig: {
            type: string;
            description: string;
            minLength: number;
        };
    };
    description: string;
    additionalProperties: boolean;
};
