function normalizeToken(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ");
}

export function composeGesturePhrase(rawTokens, phrases, fallback) {
  const tokens = rawTokens
    .map((raw) => ({ raw: raw.trim(), normalized: normalizeToken(raw) }))
    .filter((token) => token.normalized);
  if (tokens.length === 0) return "";

  const sortedPhrases = phrases
    .filter((phrase) => phrase.steps.length >= 2 && phrase.output.trim())
    .map((phrase) => ({
      output: phrase.output.trim(),
      steps: phrase.steps.map(normalizeToken),
    }))
    .sort((left, right) => right.steps.length - left.steps.length);
  const composed = [];
  let matchedPhrases = 0;

  for (let index = 0; index < tokens.length;) {
    const phrase = sortedPhrases.find((candidate) =>
      candidate.steps.every(
        (step, offset) => tokens[index + offset]?.normalized === step,
      ),
    );
    if (phrase) {
      composed.push(phrase.output);
      matchedPhrases += 1;
      index += phrase.steps.length;
    } else {
      composed.push(tokens[index].raw);
      index += 1;
    }
  }

  if (matchedPhrases === 1 && composed.length === 1) {
    return composed[0];
  }
  const expandedTokens = composed.flatMap((part) =>
    part
      .replace(/[.!?]+$/g, "")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter(Boolean),
  );
  return fallback(expandedTokens);
}
