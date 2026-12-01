export interface VocabularyGroup {
  category: string;
  words: string[];
}

export const FSL_VOCABULARY_ROADMAP: VocabularyGroup[] = [
  {
    category: "Letters",
    words: "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""),
  },
  {
    category: "Numbers",
    words: ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"],
  },
  {
    category: "Colors",
    words: ["red", "blue", "green", "yellow", "black", "white", "orange", "purple", "brown", "pink"],
  },
  {
    category: "People & Family",
    words: [
      "I",
      "you",
      "he",
      "she",
      "we",
      "they",
      "mother",
      "father",
      "brother",
      "sister",
      "child",
      "family",
      "friend",
      "teacher",
      "student",
    ],
  },
  {
    category: "Actions",
    words: [
      "need",
      "want",
      "go",
      "come",
      "eat",
      "drink",
      "help",
      "learn",
      "work",
      "read",
      "write",
      "call",
      "wait",
      "buy",
    ],
  },
  {
    category: "Places",
    words: [
      "home",
      "school",
      "bathroom",
      "hospital",
      "market",
      "store",
      "classroom",
      "library",
      "church",
      "clinic",
    ],
  },
  {
    category: "Time",
    words: [
      "now",
      "today",
      "tomorrow",
      "yesterday",
      "later",
      "morning",
      "afternoon",
      "evening",
      "tonight",
    ],
  },
  {
    category: "Feelings & Health",
    words: [
      "happy",
      "sad",
      "angry",
      "scared",
      "worried",
      "tired",
      "sick",
      "hurt",
      "hungry",
      "thirsty",
      "full",
    ],
  },
  {
    category: "Questions",
    words: ["what", "where", "when", "who", "why", "how"],
  },
  {
    category: "Daily Needs",
    words: ["water", "food", "medicine", "money", "phone", "pain", "breakfast", "lunch", "dinner"],
  },
  {
    category: "Greetings & Courtesy",
    words: [
      "hello",
      "good morning",
      "good afternoon",
      "good evening",
      "good night",
      "goodbye",
      "please",
      "sorry",
      "thank you",
    ],
  },
];

export const FSL_SENTENCE_FRAMES = [
  {
    signs: ["I", "need", "water"],
    sentence: "I need water.",
    purpose: "Ask for something you need.",
  },
  {
    signs: ["I", "want", "eat", "food"],
    sentence: "I want to eat food.",
    purpose: "Share what you want to do.",
  },
  {
    signs: ["where", "bathroom"],
    sentence: "Where is the bathroom?",
    purpose: "Ask where a place is.",
  },
  {
    signs: ["I", "feel", "tired", "today"],
    sentence: "I feel tired today.",
    purpose: "Describe how you feel and when.",
  },
  {
    signs: ["you", "go", "school", "tomorrow"],
    sentence: "You go to school tomorrow.",
    purpose: "Combine a person, action, place, and time.",
  },
];

export function normalizeVocabularyWord(word: string): string {
  return word
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ");
}
