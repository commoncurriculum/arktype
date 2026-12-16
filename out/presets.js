export const presets = {
    // what nothing set writes, named to say so
    fastest: { optimize: "speed", lazy: true },
    smallest: { optimize: "size", lazy: false },
    introspectable: {
        members: {
            expression: true,
            description: true,
            json: true,
            toJSON: true,
            toJsonSchema: true,
            "~standard.jsonSchema": true
        }
    }
};
// runtime checks of what the build verified, which arktype's own Types lack
export const productionDefaults = {
    freeze: false,
    creationChecks: "none",
    config: false
};
// a production build leaves out runtime checks, a test checks helpers too, and
// a dev server writes validators into the modules reading them, as a module of
// its own per unit would be a request of its own
export const withEnvironment = (opts, { production, testing, serving, esm }) => opts.runtime === "arktype" ?
    opts
    : {
        ...(production && productionDefaults),
        ...(testing && { creationChecks: "helpers" }),
        ...(serving && { inline: true }),
        ...(esm && { esm }),
        ...opts
    };
export const isProductionEnv = () => process.env.NODE_ENV === "production";
// a preset sets what nothing else does; runtime: "arktype" takes none of it
export const withPreset = (opts) => {
    const { preset, ...set } = definedOf(opts);
    if (set.runtime === "arktype")
        return set;
    const defaults = preset ? presets[preset] : {};
    const members = { ...defaults.members, ...set.members };
    const optimize = set.optimize ?? defaults.optimize;
    return {
        ...defaults,
        ...set,
        ...(Object.keys(members).length && { members }),
        // errors are written as validators are unless set apart
        ...((set.optimizeErrors ?? optimize) && {
            optimizeErrors: set.optimizeErrors ?? optimize
        })
    };
};
// an option set undefined is unset, so it overrides nothing
export const definedOf = (o) => {
    const result = {};
    for (const [k, v] of Object.entries(o)) {
        if (v === undefined)
            continue;
        result[k] =
            k === "members" && v && typeof v === "object" ? definedOf(v) : v;
    }
    return result;
};
