import { GoogleGenAI, Chat, Modality } from "@google/genai";
import { config } from "./config";

export class DicoManager {
  private ai: GoogleGenAI;
  private chatInstance: Chat | null = null;
  private currentModelName: string = "";

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  }

  async getChat(mode: 'L' | 'T' | 'I') {
    const modelName = mode === 'T' ? config.ai.models.pro : config.ai.models.default;
    
    if (!this.chatInstance || this.currentModelName !== modelName) {
      this.chatInstance = this.ai.chats.create({
        model: modelName,
        config: {
          thinkingConfig: mode === 'T' ? { thinkingBudget: config.ai.instructions.thinkingBudget } : undefined,
          tools: mode === 'I' ? [{ googleSearch: {} }] : undefined,
          systemInstruction: config.ai.instructions.dico
        }
      });
      this.currentModelName = modelName;
    }
    return this.chatInstance;
  }

  async summarize(text: string) {
    if (!text || text.trim().length < 10) return null;
    try {
      const response = await this.ai.models.generateContent({
        model: config.ai.models.default,
        contents: `${config.ai.instructions.summarizer}: ${text.slice(0, 3000)}`
      });
      return response.text;
    } catch (e) {
      console.error("Dico Summarization failed", e);
      return null;
    }
  }

  async generateTTS(text: string) {
    return await this.ai.models.generateContent({
      model: config.ai.models.tts,
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
      }
    });
  }
}