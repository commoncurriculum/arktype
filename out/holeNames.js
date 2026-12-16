import { hashOf, isDotAccessible } from "arktype/util";
import { holeNameMarker } from "arktype/schema";
// reads no files, so the docs playground names a function as a build does
/** the name a function's declaration gives it, or "" where arktype calls it */
export const declaredNameOf = (node, parent = node.parent) => {
    if (node.id)
        return node.id.name;
    switch (parent?.type) {
        case "VariableDeclarator":
            return parent.init === node && parent.id.type === "Identifier" ?
                parent.id.name
                : undefined;
        case "Property":
            return (parent.value === node &&
                parent.kind === "init" &&
                !parent.computed &&
                parent.key.type === "Identifier") ?
                parent.key.name
                : undefined;
        case "ArrayExpression":
        case "ReturnStatement":
            return "";
        case "ArrowFunctionExpression":
            return parent.body === node ? "" : undefined;
        case "CallExpression":
        case "NewExpression":
            return parent.callee === node ? undefined : "";
    }
};
// where each function is among those of its module declared with its name
export const namedPlacesOf = (functions, startOf, declaredOf) => {
    const counts = new Map();
    const places = new Map();
    for (const f of [...functions].sort((l, r) => startOf(l) - startOf(r))) {
        const declared = declaredOf(f);
        const place = counts.get(declared) ?? 0;
        counts.set(declared, place + 1);
        places.set(f, place);
    }
    return places;
};
// a placeholder led by the declared name, which arktype sorts by, then what tells
// it from others of that name in its module: where it's among them, which a
// plugin rewriting the module keeps, though not where it starts. A Type's id
// holds this, so what reads it in another module knows it for the same Type
export const holeNameOf = (declared, path, place) => `${declared === undefined ? ""
    : isDotAccessible(declared) ? declared
        : "fn"}${holeNameMarker}${hashOf(`${path}:${declared}:${place}`)}`;
