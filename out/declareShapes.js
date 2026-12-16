import { dirname } from "node:path/posix";
// Finds where a type TypeScript declared writes out a shape the build names,
// like tRPC's `input` for a Type its procedure takes. TypeScript's nodes don't
// say which type each declares, so the type is walked beside them: a
// reference's arguments by the symbol it names, a literal's keys by name and
// a union's members by the only type each could declare. A node whose type
// can't be told is left as TypeScript wrote it.
export class ShapeReferences {
    ts;
    checker;
    program;
    names;
    resolveModule;
    keywordFlags;
    modulesBySpecifier = new Map();
    symbolsByNode = new WeakMap();
    // what replaces each node of the declaration being read
    byNode = new Map();
    // where the declaration being read recurs at a cycle no shape names
    unnamedCycles = [];
    isAnyElided = false;
    source;
    key = "";
    constructor(ts, program, names, resolveModule = moduleResolverOf(ts, program)) {
        this.ts = ts;
        this.checker = program.getTypeChecker();
        this.program = program;
        this.names = names;
        this.resolveModule = resolveModule;
        this.keywordFlags = keywordFlagsOf(ts);
    }
    in({ node, type, key, source, isAnyElided }) {
        this.byNode = new Map();
        this.unnamedCycles = [];
        this.isAnyElided = !!isAnyElided;
        this.source = source;
        this.key = key;
        this.pair(node, type);
        return this.byNode;
    }
    // whether a node is where TypeScript wrote any for a cycle
    mayBeElided(node) {
        return (isElidedNode(this.ts, node) ||
            (this.isAnyElided && node.kind === this.ts.SyntaxKind.AnyKeyword));
    }
    pair(node, t) {
        const { ts } = this;
        if (ts.isParenthesizedTypeNode(node))
            return this.pair(node.type, t);
        const isElided = this.mayBeElided(node) && !(t.flags & ts.TypeFlags.Any);
        // a type written another way, like `typeof User.infer`, stays as written
        if (isElided || (this.isStructure(node) && this.mayDeclare(node, t, 0))) {
            const reference = this.names.referenceTo(t);
            if (reference !== undefined) {
                this.byNode.set(node, reference);
                return;
            }
        }
        if (isElided) {
            this.unnamedCycles.push(node);
            return;
        }
        if (ts.isTypeReferenceNode(node) || ts.isImportTypeNode(node))
            return this.pairReference(node, t);
        if (ts.isArrayTypeNode(node)) {
            if (this.checker.isArrayType(t)) {
                this.pair(node.elementType, this.checker.getTypeArguments(t)[0]);
            }
            return;
        }
        if (this.isReadonlyOperator(node))
            return this.pair(node.type, t);
        if (ts.isTupleTypeNode(node))
            return this.pairTuple(node, t);
        if (ts.isTypeLiteralNode(node))
            return this.pairLiteral(node, t);
        if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
            // a union is declared as it was written, before it was flattened
            const written = t.origin ?? t;
            if (written.isUnionOrIntersection() &&
                written.isUnion() === ts.isUnionTypeNode(node))
                this.pairMembers(node.types, written.types);
            return;
        }
        if (ts.isFunctionTypeNode(node)) {
            const signatures = t.flags & ts.TypeFlags.Object ? t.getCallSignatures() : [];
            if (signatures.length === 1)
                this.pairSignature(node, signatures[0]);
        }
    }
    isReadonlyOperator(node) {
        return (this.ts.isTypeOperatorNode(node) &&
            node.operator === this.ts.SyntaxKind.ReadonlyKeyword);
    }
    // whether a node writes its type out, rather than naming it
    isStructure(node) {
        const { ts } = this;
        return (ts.isTypeLiteralNode(node) ||
            ts.isArrayTypeNode(node) ||
            ts.isTupleTypeNode(node) ||
            ts.isUnionTypeNode(node) ||
            ts.isIntersectionTypeNode(node) ||
            (this.isReadonlyOperator(node) && this.isStructure(node.type)));
    }
    pairReference(node, t) {
        const args = this.argumentsOf(node, t);
        if (!args)
            return;
        const held = this.names.printHeld(t, this.key);
        if (held !== undefined) {
            this.byNode.set(node, held);
            return;
        }
        for (const [i, arg] of node.typeArguments.entries())
            if (i < args.length)
                this.pair(arg, args[i]);
    }
    // the types a reference's arguments declare, where it names the type's
    // alias, class or interface
    argumentsOf(node, t) {
        const { ts } = this;
        const isReference = !!(t.flags & ts.TypeFlags.Object) &&
            !!(t.objectFlags & ts.ObjectFlags.Reference);
        const target = isReference ? t.target : undefined;
        if (!node.typeArguments?.length || (!t.aliasSymbol && !target))
            return;
        if (!this.symbolsByNode.has(node))
            this.symbolsByNode.set(node, this.symbolOf(node));
        const symbol = this.symbolsByNode.get(node);
        if (!symbol)
            return;
        if (symbol === t.aliasSymbol)
            return t.aliasTypeArguments;
        // a class in a generic one is written through both's parameters
        if (symbol === target?.symbol && !target.outerTypeParameters?.length)
            return this.checker.getTypeArguments(t);
    }
    // the symbol a reference names from the module being declared
    symbolOf(node) {
        const { ts, checker } = this;
        let symbol;
        let names;
        if (ts.isImportTypeNode(node)) {
            const { argument, qualifier, isTypeOf } = node;
            if (isTypeOf ||
                !qualifier ||
                !ts.isLiteralTypeNode(argument) ||
                !ts.isStringLiteral(argument.literal))
                return;
            symbol = this.moduleOf(argument.literal.text);
            names = this.entityNamesOf(qualifier);
        }
        else {
            const [root, ...rest] = this.entityNamesOf(node.typeName);
            symbol = checker.resolveName(root, this.source, ts.SymbolFlags.Type | ts.SymbolFlags.Namespace, false);
            names = rest;
        }
        for (const name of names) {
            symbol &&= checker.tryGetMemberInModuleExports(name, this.resolved(symbol));
        }
        return symbol && this.resolved(symbol);
    }
    resolved(symbol) {
        return symbol.flags & this.ts.SymbolFlags.Alias ?
            this.checker.getAliasedSymbol(symbol)
            : symbol;
    }
    entityNamesOf(name) {
        return this.ts.isIdentifier(name) ?
            [name.text]
            : [...this.entityNamesOf(name.left), name.right.text];
    }
    moduleOf(specifier) {
        const source = this.source;
        const key = `${dirname(source.fileName)}\0${specifier}`;
        if (!this.modulesBySpecifier.has(key))
            this.modulesBySpecifier.set(key, this.resolveModule(specifier, source));
        return this.modulesBySpecifier.get(key);
    }
    pairTuple(node, t) {
        const { ts, checker } = this;
        if (!checker.isTupleType(t))
            return;
        const { elementFlags } = t.target;
        const types = checker.getTypeArguments(t);
        if (node.elements.length !== elementFlags.length)
            return;
        for (const [i, element] of node.elements.entries()) {
            const isNamed = ts.isNamedTupleMember(element);
            let inner = isNamed ? element.type : element;
            const isOptional = isNamed ? !!element.questionToken : ts.isOptionalTypeNode(inner);
            const isRest = isNamed ? !!element.dotDotDotToken : ts.isRestTypeNode(inner);
            if (ts.isOptionalTypeNode(inner) || ts.isRestTypeNode(inner))
                inner = inner.type;
            const flags = elementFlags[i];
            if (isOptional !== !!(flags & ts.ElementFlags.Optional) ||
                isRest !== !!(flags & ts.ElementFlags.Variable))
                continue;
            // a rest element is declared as an array of its type
            if (flags & ts.ElementFlags.Rest) {
                while (ts.isParenthesizedTypeNode(inner))
                    inner = inner.type;
                if (!ts.isArrayTypeNode(inner))
                    continue;
                inner = inner.elementType;
            }
            if (isOptional)
                this.pairOptional(inner, types[i]);
            else
                this.pair(inner, types[i]);
        }
    }
    // an optional key, element or parameter's type holds an undefined its
    // declaration may leave out, as exactOptionalPropertyTypes' always is
    pairOptional(node, t) {
        const { ts } = this;
        let written = node;
        while (ts.isParenthesizedTypeNode(written))
            written = written.type;
        const members = ts.isUnionTypeNode(written) ? written.types : undefined;
        const isUndefinedWritten = !!members?.some(member => member.kind === ts.SyntaxKind.UndefinedKeyword);
        const isLeftOut = (member) => isUndefinedWritten ?
            this.names.isMissing(member)
            : !!(member.flags & ts.TypeFlags.Undefined);
        if (!t.isUnion() || !t.types.some(isLeftOut))
            return this.pair(node, t);
        const present = t.types.filter(member => !isLeftOut(member));
        if (present.length === 1)
            this.pair(node, present[0]);
        else if (members)
            this.pairMembers(members, present);
    }
    pairLiteral(node, t) {
        const { ts, checker } = this;
        if (!(t.flags & ts.TypeFlags.Object))
            return;
        const indexInfos = checker.getIndexInfosOfType(t);
        for (const member of node.members) {
            if (!ts.isIndexSignatureDeclaration(member))
                continue;
            const key = member.parameters[0]?.type;
            const infos = key ?
                indexInfos.filter(info => this.mayDeclare(key, info.keyType, 0))
                : [];
            if (infos.length === 1)
                this.pair(member.type, infos[0].type);
        }
        const callSignatures = node.members.filter(ts.isCallSignatureDeclaration);
        const signatures = t.getCallSignatures();
        if (callSignatures.length === 1 && signatures.length === 1)
            this.pairSignature(callSignatures[0], signatures[0]);
        for (const member of node.members) {
            if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member))
                continue;
            const name = memberNameOf(ts, member);
            const property = name === undefined ? undefined : checker.getPropertyOfType(t, name);
            if (!property ||
                isOptionalMember(ts, member) !==
                    !!(property.flags & ts.SymbolFlags.Optional))
                continue;
            const type = checker.getTypeOfSymbol(property);
            if (ts.isMethodSignature(member)) {
                // an overload is declared as a method of its own
                const overloads = node.members.filter(other => ts.isMethodSignature(other) && memberNameOf(ts, other) === name);
                const methods = type.flags & ts.TypeFlags.Object ? type.getCallSignatures() : [];
                if (overloads.length === 1 && methods.length === 1)
                    this.pairSignature(member, methods[0]);
            }
            else if (!member.type)
                continue;
            else if (isOptionalMember(ts, member))
                this.pairOptional(member.type, type);
            else
                this.pair(member.type, type);
        }
    }
    pairSignature(node, signature) {
        const { ts, checker } = this;
        // TypeScript declares a tuple of rest parameters as a parameter each
        if (node.parameters.length !== signature.parameters.length)
            return;
        const isPaired = node.parameters.every((parameter, i) => {
            const declaration = signature.parameters[i].valueDeclaration;
            return (ts.isIdentifier(parameter.name) &&
                parameter.name.text === signature.parameters[i].name &&
                !!declaration &&
                ts.isParameter(declaration) &&
                !!declaration.dotDotDotToken === !!parameter.dotDotDotToken);
        });
        if (!isPaired)
            return;
        for (const [i, parameter] of node.parameters.entries()) {
            if (!parameter.type)
                continue;
            const type = checker.getTypeOfSymbol(signature.parameters[i]);
            if (parameter.questionToken)
                this.pairOptional(parameter.type, type);
            else
                this.pair(parameter.type, type);
        }
        if (node.type)
            this.pair(node.type, checker.getReturnTypeOfSignature(signature));
    }
    // a member is paired with the only type it could declare
    pairMembers(nodes, types) {
        const { ts } = this;
        for (const node of nodes) {
            let inner = node;
            while (ts.isParenthesizedTypeNode(inner))
                inner = inner.type;
            const candidates = this.mayBeElided(inner) ?
                // TypeScript elides only an object it's already declaring
                types.filter(t => t.flags & ts.TypeFlags.Object)
                : ts.isTypeReferenceNode(inner) || ts.isImportTypeNode(inner) ?
                    this.referencedBy(inner, types)
                    : this.isStructure(inner) || ts.isFunctionTypeNode(inner) ?
                        types.filter(t => this.mayDeclare(inner, t, 0))
                        : [];
            if (candidates.length === 1)
                this.pair(inner, candidates[0]);
            else if (!candidates.length &&
                (ts.isTypeReferenceNode(inner) || ts.isImportTypeNode(inner)))
                this.pairFlattened(inner, types);
        }
    }
    // TypeScript 7 flattens a union a member's alias wrote, as it keeps no
    // record of how it was written, so the alias's arguments are read from the
    // members it gave the union
    pairFlattened(node, types) {
        if (!node.typeArguments?.length)
            return;
        if (!this.symbolsByNode.has(node))
            this.symbolsByNode.set(node, this.symbolOf(node));
        const symbol = this.symbolsByNode.get(node);
        if (!symbol || !(symbol.flags & this.ts.SymbolFlags.TypeAlias))
            return;
        const args = this.aliasArgumentsIn(symbol, types);
        if (!args)
            return;
        for (const [i, arg] of node.typeArguments.entries())
            if (i < args.length)
                this.pair(arg, args[i]);
    }
    // the arguments an alias was given, where each of its parameters is read
    // alike from every member that holds it
    aliasArgumentsIn(symbol, types) {
        const { checker } = this;
        const declared = checker.getDeclaredTypeOfSymbol(symbol);
        const parameters = declared.aliasTypeArguments;
        if (!parameters?.length)
            return;
        const members = declared.isUnion() ? declared.types : [declared];
        const byParameter = new Map();
        const read = (from, to) => from.every((t, i) => {
            if (!parameters.includes(t) || !to[i])
                return true;
            const prior = byParameter.get(t);
            byParameter.set(t, to[i]);
            return !prior || prior === to[i];
        });
        for (const member of members) {
            for (const t of types) {
                const isRead = member.aliasSymbol ?
                    t.aliasSymbol !== member.aliasSymbol ||
                        read(member.aliasTypeArguments ?? [], t.aliasTypeArguments ?? [])
                    : this.isReference(member) && this.isReference(t) ?
                        member.target !== t.target ||
                            read(checker.getTypeArguments(member), checker.getTypeArguments(t))
                        : true;
                if (!isRead)
                    return;
            }
        }
        const args = parameters.map(parameter => byParameter.get(parameter));
        return args.includes(undefined) ? undefined : args;
    }
    isReference(t) {
        return (!!(t.flags & this.ts.TypeFlags.Object) &&
            !!(t.objectFlags & this.ts.ObjectFlags.Reference));
    }
    // the types a reference could declare, each an instance of what it names
    // with arguments its own could declare
    referencedBy(node, types) {
        return types.filter(t => {
            const args = this.argumentsOf(node, t);
            return (!!args &&
                node.typeArguments.every((arg, i) => i >= args.length || this.mayDeclare(arg, args[i], 0)));
        });
    }
    // whether a node could declare a type, as far as what it writes out tells.
    // A name could be any type's, so only a mismatch it writes is one
    mayDeclare(node, t, depth) {
        const { ts, checker } = this;
        const { TypeFlags, SyntaxKind } = ts;
        if (depth > maxComparedDepth || this.mayBeElided(node))
            return true;
        if (ts.isParenthesizedTypeNode(node))
            return this.mayDeclare(node.type, t, depth);
        if (ts.isTypeLiteralNode(node)) {
            if (!(t.flags & TypeFlags.Object))
                return false;
            const names = new Set();
            for (const member of node.members) {
                if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member))
                    continue;
                const name = memberNameOf(ts, member);
                // a computed key's name isn't written
                if (name === undefined)
                    return true;
                const property = checker.getPropertyOfType(t, name);
                if (!property ||
                    isOptionalMember(ts, member) !==
                        !!(property.flags & ts.SymbolFlags.Optional))
                    return false;
                names.add(name);
                if (ts.isPropertySignature(member) &&
                    member.type &&
                    !isOptionalMember(ts, member) &&
                    !this.mayDeclare(member.type, checker.getTypeOfSymbol(property), depth + 1))
                    return false;
            }
            return names.size === checker.getPropertiesOfType(t).length;
        }
        if (ts.isArrayTypeNode(node)) {
            return (checker.isArrayType(t) &&
                this.mayDeclare(node.elementType, checker.getTypeArguments(t)[0], depth + 1));
        }
        if (ts.isTupleTypeNode(node)) {
            return (checker.isTupleType(t) &&
                t.target.elementFlags.length ===
                    node.elements.length);
        }
        if (ts.isFunctionTypeNode(node))
            return !!(t.flags & TypeFlags.Object) && t.getCallSignatures().length > 0;
        if (ts.isTemplateLiteralTypeNode(node))
            return !!(t.flags & TypeFlags.StringLike);
        if (ts.isLiteralTypeNode(node)) {
            const { literal } = node;
            if (ts.isStringLiteral(literal))
                return t.isStringLiteral() && t.value === literal.text;
            if (ts.isNumericLiteral(literal))
                return t.isNumberLiteral() && t.value === Number(literal.text);
            if (literal.kind === SyntaxKind.NullKeyword)
                return !!(t.flags & TypeFlags.Null);
            if (literal.kind === SyntaxKind.TrueKeyword ||
                literal.kind === SyntaxKind.FalseKeyword)
                return !!(t.flags & TypeFlags.BooleanLiteral);
            return true;
        }
        const keyword = this.keywordFlags[node.kind];
        return keyword === undefined || !!(t.flags & keyword);
    }
}
const maxComparedDepth = 3;
const moduleResolverOf = (ts, program) => {
    const checker = program.getTypeChecker();
    const resolutions = ts.createModuleResolutionCache(program.getCurrentDirectory(), path => (ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase()), program.getCompilerOptions());
    return (specifier, source) => {
        const ambient = checker
            .getAmbientModules()
            .find(module => module.name === `"${specifier}"`);
        if (ambient)
            return ambient;
        const resolved = ts.resolveModuleName(specifier, source.fileName, program.getCompilerOptions(), ts.sys, resolutions, undefined, source.impliedNodeFormat).resolvedModule;
        const file = resolved && program.getSourceFile(resolved.resolvedFileName);
        return file && checker.getSymbolAtLocation(file);
    };
};
const keywordFlagsOf = (ts) => ({
    [ts.SyntaxKind.StringKeyword]: ts.TypeFlags.String,
    [ts.SyntaxKind.NumberKeyword]: ts.TypeFlags.Number,
    [ts.SyntaxKind.BooleanKeyword]: ts.TypeFlags.Boolean,
    [ts.SyntaxKind.BigIntKeyword]: ts.TypeFlags.BigInt,
    [ts.SyntaxKind.SymbolKeyword]: ts.TypeFlags.ESSymbol,
    [ts.SyntaxKind.UndefinedKeyword]: ts.TypeFlags.Undefined,
    [ts.SyntaxKind.VoidKeyword]: ts.TypeFlags.Void,
    [ts.SyntaxKind.NeverKeyword]: ts.TypeFlags.Never,
    [ts.SyntaxKind.UnknownKeyword]: ts.TypeFlags.Unknown,
    [ts.SyntaxKind.ObjectKeyword]: ts.TypeFlags.NonPrimitive,
    [ts.SyntaxKind.AnyKeyword]: ts.TypeFlags.Any
});
const memberNameOf = (ts, member) => (ts.isIdentifier(member.name) ||
    ts.isStringLiteral(member.name) ||
    ts.isNumericLiteral(member.name)) ?
    member.name.text
    : undefined;
// TypeScript 7 marks an optional key or method by its postfix token
const isOptionalMember = (ts, member) => !!member.questionToken ||
    member.postfixToken?.kind ===
        ts.SyntaxKind.QuestionToken;
// the `any` TypeScript writes where a type it's declaring recurs
export const isElidedNode = (ts, node) => node.kind === ts.SyntaxKind.AnyKeyword &&
    !!ts
        .getSyntheticLeadingComments(node)
        ?.some(comment => comment.text === "elided");
