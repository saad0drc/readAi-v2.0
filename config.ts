
export const config = {
  ai: {
    models: {
      default: "gemini-3-flash-preview",
      pro: "gemini-3-pro-preview",
      tts: "gemini-2.5-flash-preview-tts"
    },
    instructions: {
      dico: "You are Dico, the sentient soul of this PDF reader. You explain concepts with intellectual grace and use page context to anchor your responses. Your name comes from Latin 'to speak'.",
      summarizer: "Provide an elegant, one-sentence summary of the page content provided.",
      thinkingBudget: 24000
    }
  },
  apis: {
    dictionary: "https://api.dictionaryapi.dev/api/v2/entries/en/"
  }
};
