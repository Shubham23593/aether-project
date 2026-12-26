export type LinkType = "depends_on" | "related_to" | "conflicts_with";
export type RequirementLink = { targetId: string; type: LinkType };
export type ValidationItem = {
  _id: unknown;
  description: string;
  status: string;
  links?: Array<{ targetId: unknown; type: string }>;
};
type ExtractedItem = ValidationItem & {
  requirementId: string;
  extractionId: string;
  issues?: Array<{ issueType?: string; relatedRequirementIds?: string[] }>;
  suggestedDependencies?: string[];
};

function words(text: string) {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) || []);
}

export function similarity(first: string, second: string) {
  const a = words(first);
  const b = words(second);
  const intersection = [...a].filter((word) => b.has(word)).length;
  return a.size && b.size ? intersection / new Set([...a, ...b]).size : 0;
}

const ACTOR_WORDS = /\b(user|users|admin|administrator|customer|customers|buyer|seller|system|service|api|client|server|application|app|browser|platform|owner|manager|member|developer|guest|operator|visitor|merchant|vendor|student|staff|account|module|database|webhook|scheduler|worker)\b/i;
const POSITIVE_MODAL = /\b(must|shall|should|will|always|required\s+to|allowed\s+to|able\s+to|supports?)\b/i;
const NEGATIVE_MODAL = /\b(must\s+not|shall\s+not|should\s+not|will\s+not|cannot|can\s+not|never|forbidden|prohibited|disallowed|unauthorized|not\s+allowed|not\s+store|must\s+never)\b/i;
const VALIDATION_STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "must", "shall", "should", "will", "not", "can", "cannot", "able", "allowed",
  "never", "always", "have", "has", "had", "into", "when", "then", "also",
  "system", "user", "users", "application", "platform", "service", "data"
]);

function keyTerms(text: string): Set<string> {
  const raw = text.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  return new Set(raw.filter((w) => !VALIDATION_STOP.has(w)));
}

function hasOpposingModality(a: string, b: string): boolean {
  const aNeg = NEGATIVE_MODAL.test(a);
  const bNeg = NEGATIVE_MODAL.test(b);
  const aPos = POSITIVE_MODAL.test(a) && !aNeg;
  const bPos = POSITIVE_MODAL.test(b) && !bNeg;
  return (aPos && bNeg) || (aNeg && bPos);
}

export function detectContradictions(items: ValidationItem[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const active = items.filter((i) => i.status !== "rejected");
  const termMap = new Map(active.map((i) => [String(i._id), keyTerms(i.description)]));

  for (let i = 0; i < active.length; i++) {
    const first = active[i]!;
    const firstId = String(first._id);
    const firstTerms = termMap.get(firstId)!;
    if (firstTerms.size < 2) continue;

    for (let j = i + 1; j < active.length; j++) {
      const second = active[j]!;
      const secondId = String(second._id);
      if (!hasOpposingModality(first.description, second.description)) continue;
      const secondTerms = termMap.get(secondId)!;
      const shared = [...firstTerms].filter((t) => secondTerms.has(t));
      const overlap = shared.length / Math.min(firstTerms.size, secondTerms.size || 1);
      if (shared.length >= 2 && overlap >= 0.45) {
        const firstList = map.get(firstId) || [];
        firstList.push(secondId);
        map.set(firstId, firstList);

        const secondList = map.get(secondId) || [];
        secondList.push(firstId);
        map.set(secondId, secondList);
      }
    }
  }
  return map;
}

export function validateRequirements(items: ValidationItem[]) {
  const contradictionsMap = detectContradictions(items);
  return items.map((item) => {
    const id = String(item._id);
    const duplicates = items.filter((other) =>
      String(other._id) !== id && other.status !== "rejected" &&
      similarity(item.description, other.description) >= 0.8
    ).map((other) => String(other._id));
    const contradictions = contradictionsMap.get(id) || [];
    const findings: string[] = [];
    if (item.description.trim().split(/\s+/).length < 5) findings.push("Add enough detail to verify the requirement.");
    if (!ACTOR_WORDS.test(item.description)) findings.push("Specify the actor or system component responsible.");
    if (!/\b(must|shall|should|will|can|cannot|when|if|upon|before|after|within|at\s+least|at\s+most)\b/i.test(item.description)) {
      findings.push("Add a clear obligation or measurable trigger condition.");
    }
    if (/\b(fast|easy|efficient|user.friendly|appropriate|etc|as needed|sometimes|soon|secure|flexible|intuitive|robust|scalable)\b/i.test(item.description)) {
      findings.push("Replace vague terms with measurable conditions.");
    }
    if (/\b(it|they|this|that)\b/i.test(item.description)) findings.push("Check that pronouns have a clear reference.");
    if (/\b(and\/or|and|or)\b/i.test(item.description)) findings.push("Check whether this contains multiple conditions.");
    if (contradictions.length > 0) {
      findings.push(`Potential contradiction detected with ${contradictions.length} other requirement(s) (opposing obligation).`);
    }
    return { id, duplicates, contradictions, findings };
  });
}

export function createsDependencyCycle(items: ValidationItem[], sourceId: string, targets: string[]) {
  const byId = new Map(items.map((item) => [String(item._id), item]));
  function reachesSource(id: string, seen: Set<string>): boolean {
    if (id === sourceId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (byId.get(id)?.links || []).some((link) =>
      link.type === "depends_on" && reachesSource(String(link.targetId), seen)
    );
  }
  return targets.some((id) => reachesSource(id, new Set()));
}

export function suggestLinks(items: ExtractedItem[]) {
  return items.map((item) => {
    const suggestions: RequirementLink[] = [];
    for (const other of items) {
      if (String(item._id) === String(other._id)) continue;
      const sameExtraction = item.extractionId === other.extractionId;
      const reference = other.requirementId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const dependency = sameExtraction && (item.suggestedDependencies?.includes(other.requirementId) ||
        new RegExp(`\\b(?:depends on|requires|after)\\s+${reference}\\b`, "i").test(item.description));
      const conflict = sameExtraction && item.issues?.some((issue) =>
        issue.issueType === "Potential Conflict" && issue.relatedRequirementIds?.includes(other.requirementId)
      );
      if (dependency || conflict) suggestions.push({ targetId: String(other._id), type: dependency ? "depends_on" : "conflicts_with" });
    }
    return { id: String(item._id), suggestions };
  });
}

export function approvedGraph<T extends ValidationItem>(items: T[]) {
  const accepted = items.filter((item) => item.status === "accepted");
  const ids = new Set(accepted.map((item) => String(item._id)));
  return {
    nodes: accepted,
    edges: accepted.flatMap((item) => (item.links || [])
      .filter((link) => ids.has(String(link.targetId)))
      .map((link) => ({
        source: String(item._id),
        target: String(link.targetId),
        type: link.type
      })))
  };
}
