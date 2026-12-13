import terms from "../data/tcm-decoction-route.source.json";

export function isDecoctionRoute(text: string): boolean {
  return terms.routeTerms.some(term => text.includes(term));
}

export function hasDecoctionMethodHint(method: string): boolean {
  return terms.methodHints.some(term => String(method).includes(term));
}
