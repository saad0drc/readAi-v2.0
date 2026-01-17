
import React, { useState, useCallback, useRef, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import { GoogleGenAI, Type, Modality, Chat } from "@google/genai";
import PageRenderer from './components/PageRenderer';
import ThumbnailItem from './components/ThumbnailItem';

const pdfjsLib = (pdfjs as any).default || pdfjs;
const PDF_JS_VERSION = '3.11.174';

// --- Neural Utilities ---
function decode(base64: string) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes;
}

async function decodeAudioData(data: Uint8Array, ctx: AudioContext, sampleRate: number, numChannels: number): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const broadcastHighlight = (text: string, clear: boolean = false) => {
  window.dispatchEvent(new CustomEvent('readai-highlight', { detail: { text, clear } }));
};

// --- Sentient Components ---

const DicoInkIcon = ({ className, active }: { className?: string, active?: boolean }) => (
  <div className={`relative flex items-center justify-center ${className} ${active ? 'inky-soul-glow' : ''}`}>
    <svg viewBox="0 0 24 24" className="w-full h-full transition-all duration-700" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 2C12 2 4 10 4 15C4 19.4183 7.58172 23 12 23C16.4183 23 20 19.4183 20 15C20 10 12 2 12 2Z" fill="currentColor" fillOpacity={active ? "0.3" : "0.05"}/>
      <path d="M12 4C12 4 6 11 6 15C6 18.3137 8.68629 21 12 21C15.3137 21 18 18.3137 18 15C18 11 12 4 12 4Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="12" cy="15" r="2" fill="currentColor" className={active ? 'animate-pulse' : ''} />
    </svg>
  </div>
);

const OutlineNode: React.FC<{ item: any; pdfDoc: any; onNavigate: (page: number) => void; level?: number }> = ({ item, pdfDoc, onNavigate, level = 0 }) => {
  const [isOpen, setIsOpen] = useState(false);
  const hasChildren = item.items && item.items.length > 0;

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (item.dest) {
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest);
        if (Array.isArray(dest)) {
          const pageIndex = await pdfDoc.getPageIndex(dest[0]);
          onNavigate(pageIndex + 1);
        }
      } catch (err) { console.error(err); }
    }
    if (hasChildren) setIsOpen(!isOpen);
  };

  return (
    <div className="flex flex-col">
      <div onClick={handleClick} className={`flex items-center gap-2 p-2 rounded-lg cursor-pointer transition-all hover:bg-slate-100 group ${level > 0 ? 'ml-4' : ''}`}>
        {hasChildren ? (
          <i className={`fas fa-caret-right text-[10px] text-slate-300 transition-transform ${isOpen ? 'rotate-90 text-blue-500' : ''}`}></i>
        ) : (
          <div className="w-2" />
        )}
        <span className="text-[10px] font-bold text-slate-600 uppercase tracking-tight truncate flex-1 group-hover:text-slate-900">{item.title}</span>
      </div>
      {isOpen && hasChildren && (
        <div className="border-l border-slate-100 ml-2">
          {item.items.map((sub: any, i: number) => <OutlineNode key={i} item={sub} pdfDoc={pdfDoc} onNavigate={onNavigate} level={level + 1} />)}
        </div>
      )}
    </div>
  );
};

// --- Sentient Reader App ---

const App: React.FC = () => {
  const [pdfDoc, setPdfDoc] = useState<any | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1.2);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDicoOpen, setIsDicoOpen] = useState(true);
  const [outline, setOutline] = useState<any[]>([]);
  const [sidebarTab, setSidebarTab] = useState<'pages' | 'index'>('pages');
  const [pageSummaries, setPageSummaries] = useState<Record<number, string>>({});

  // AI States
  const [chatMode, setChatMode] = useState<'L' | 'T' | 'I'>('L');
  const [chatHistory, setChatHistory] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [isReading, setIsReading] = useState(false);
  
  const chatInstanceRef = useRef<Chat | null>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDF_JS_VERSION}/pdf.worker.min.js`;
  }, []);

  const handleApiError = async (error: any) => {
    const msg = error.message?.toLowerCase() || "";
    if (msg.includes("403") || msg.includes("permission") || msg.includes("not found")) {
      await (window as any).aistudio.openSelectKey();
      return true;
    }
    return false;
  };

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    setPdfDoc(pdf);
    setNumPages(pdf.numPages);
    const pdfOutline = await pdf.getOutline();
    setOutline(pdfOutline || []);
    setChatHistory([{ 
      role: 'ai', 
      text: "Connection established. I am Dico, the sentient ink that flows through this digital structure. I perceive the locus of each page and await your command. How shall we traverse this depth?" 
    }]);
    chatInstanceRef.current = null;
  };

  const getPageText = async (p: number) => {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    return content.items.map((item: any) => item.str).join(' ');
  };

  // Find section title by checking outline destinations
  const findTitle = (nodes: any[], pageIdx: number): string | null => {
    // Basic mapping - in a production app we'd resolve destinations properly
    return null; 
  };

  const getPageContext = async (p: number) => {
    const text = await getPageText(p);
    const depth = Math.round((p / numPages) * 100);
    return { text, depth };
  };

  const summarizePage = async (p: number) => {
    if (pageSummaries[p] || !pdfDoc) return;
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const { text } = await getPageContext(p);
      const res = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Provide an elegant, one-sentence summary of this page content: ${text.slice(0, 3000)}`,
        config: { systemInstruction: "You are Dico, the essence of the document. Be brief, poetic, and accurate." }
      });
      if (res.text) setPageSummaries(prev => ({ ...prev, [p]: res.text }));
    } catch (e) { console.error("Summarization error", e); }
  };

  useEffect(() => {
    if (pdfDoc) summarizePage(currentPage);
  }, [currentPage, pdfDoc]);

  const readAloud = async () => {
    if (isReading) {
      audioSourceRef.current?.stop();
      broadcastHighlight('', true);
      setIsReading(false);
      return;
    }
    setIsReading(true);
    try {
      const text = await getPageText(currentPage);
      const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      for (const sentence of sentences) {
        if (!isReading) break;
        broadcastHighlight(sentence);
        const res = await ai.models.generateContent({
          model: 'gemini-2.5-flash-preview-tts',
          contents: [{ parts: [{ text: sentence }] }],
          config: { 
            responseModalities: [Modality.AUDIO], 
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } 
          }
        });
        const data = res.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (data) {
          const buffer = await decodeAudioData(decode(data), ctx, 24000, 1);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          audioSourceRef.current = source;
          source.start();
          await new Promise(r => source.onended = r);
        }
      }
    } catch (e) { await handleApiError(e); }
    finally { setIsReading(false); broadcastHighlight('', true); }
  };

  const sendChatMessage = async () => {
    if (!chatInput.trim() || isChatLoading) return;
    const prompt = chatInput;
    setChatInput('');
    setChatHistory(prev => [...prev, { role: 'user', text: prompt, locus: currentPage }]);
    setIsChatLoading(true);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const model = chatMode === 'T' ? 'gemini-3-pro-preview' : 'gemini-3-flash-preview';
      
      if (!chatInstanceRef.current || (chatInstanceRef.current as any)._model !== model) {
        chatInstanceRef.current = ai.chats.create({
          model,
          config: {
            thinkingConfig: chatMode === 'T' ? { thinkingBudget: 32768 } : undefined,
            tools: chatMode === 'I' ? [{ googleSearch: {} }] : undefined,
            systemInstruction: "You are Dico, the sentient, inky soul of this document. You speak with intellectual grace and structural awareness. You provide insights based on the PDF content, referencing the current locus (page) and depth (percentage). Be concise but profound."
          }
        });
        (chatInstanceRef.current as any)._model = model;
      }

      const { text, depth } = await getPageContext(currentPage);
      const essence = pageSummaries[currentPage] || "Distilling...";
      const contextPrompt = `[LOCUS: Page ${currentPage}, Depth: ${depth}%] [ESSENCE: ${essence}] [CONTENT: ${text.slice(0, 3000)}] USER QUERY: ${prompt}`;
      const res = await chatInstanceRef.current.sendMessage({ message: contextPrompt });
      
      const sources = res.candidates?.[0]?.groundingMetadata?.groundingChunks?.map((chunk: any) => ({
        uri: chunk.web?.uri,
        title: chunk.web?.title
      })).filter((s: any) => s.uri) || [];

      setChatHistory(prev => [...prev, { 
        role: 'ai', 
        text: res.text, 
        isThinking: chatMode === 'T', 
        sources: sources.length > 0 ? sources : undefined 
      }]);
    } catch (e) { await handleApiError(e); }
    finally { setIsChatLoading(false); }
  };

  const scrollToPage = (p: number) => {
    setCurrentPage(p);
    pageRefs.current[p - 1]?.scrollIntoView({ behavior: 'smooth' });
  };

  if (!pdfDoc) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-50 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(59,130,246,0.03)_0%,transparent_70%)] animate-pulse" />
        <div className="w-full max-w-lg p-12 text-center space-y-12 relative z-10 animate-in fade-in zoom-in duration-1000">
          <div className="flex flex-col items-center gap-6">
            <div className="w-20 h-20 bg-slate-900 rounded-3xl flex items-center justify-center text-blue-400 shadow-2xl">
              <DicoInkIcon className="w-12 h-12" active />
            </div>
            <div className="space-y-2">
              <h1 className="text-5xl font-black tracking-tighter text-slate-900 uppercase">READAI</h1>
              <p className="text-slate-400 font-bold uppercase tracking-[0.4em] text-[10px]">Neural Synchrony v3.5</p>
            </div>
          </div>
          <label className="block w-full cursor-pointer group">
            <input type="file" accept="application/pdf" onChange={onFileChange} className="hidden" />
            <div className="border border-slate-200 rounded-[3rem] p-16 bg-white transition-all group-hover:border-blue-500 group-hover:shadow-2xl group-hover:scale-[1.02] active:scale-95 shadow-lg">
              <i className="fas fa-fingerprint text-4xl text-slate-100 group-hover:text-blue-500 mb-8 block transition-all duration-500 group-hover:rotate-12"></i>
              <span className="text-xs font-black text-slate-400 uppercase tracking-[0.2em] group-hover:text-slate-900 transition-colors">Initialize Neural Link</span>
            </div>
          </label>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-50">
      <header className="h-[60px] bg-white/90 border-b border-slate-200 px-8 flex items-center justify-between z-[60] shadow-sm glass">
        <div className="flex items-center gap-8">
          <div className="flex items-center gap-4 cursor-pointer group" onClick={() => setPdfDoc(null)}>
            <div className="w-9 h-9 bg-slate-900 rounded-xl flex items-center justify-center text-white transition-all group-hover:scale-105 shadow-lg">
              <DicoInkIcon className="w-6 h-6 text-blue-400" active={isChatLoading || isReading} />
            </div>
            <div className="flex flex-col">
              <span className="text-base font-black tracking-tighter text-slate-900 uppercase">READAI</span>
              <span className="text-[7px] font-bold text-slate-400 uppercase tracking-widest">Sentient Interface</span>
            </div>
          </div>
          
          <div className="h-5 w-[1px] bg-slate-200" />
          
          <div className="flex items-center gap-4">
            <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className={`flex items-center gap-3 px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${isSidebarOpen ? 'bg-slate-900 text-white shadow-xl' : 'bg-white border border-slate-200 text-slate-400 hover:text-slate-900'}`}>
              <i className={`fas ${isSidebarOpen ? 'fa-times' : 'fa-compass'}`}></i> {isSidebarOpen ? 'Stow' : 'Navigator'}
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-4">
            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-[0.2em]">
              Locus: <span className="text-slate-900 ml-1">{currentPage} / {numPages}</span>
            </div>
            <div className="h-1 w-32 bg-slate-100 rounded-full overflow-hidden shadow-inner">
                <div className="h-full bg-blue-500 transition-all duration-700 ease-out" style={{ width: `${(currentPage/numPages)*100}%` }}></div>
            </div>
            <div className="text-[9px] font-bold text-blue-500 uppercase tracking-[0.1em]">{Math.round((currentPage/numPages)*100)}% Depth</div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center bg-slate-100/50 rounded-xl p-1 border border-slate-200/50">
             <button onClick={() => setZoom(z => Math.max(0.5, z-0.1))} className="w-8 h-8 flex items-center justify-center hover:bg-white rounded-lg transition-all text-slate-400 hover:text-blue-500"><i className="fas fa-minus text-[10px]"></i></button>
             <span className="w-10 text-center text-[10px] font-black">{Math.round(zoom * 100)}%</span>
             <button onClick={() => setZoom(z => Math.min(3, z+0.1))} className="w-8 h-8 flex items-center justify-center hover:bg-white rounded-lg transition-all text-slate-400 hover:text-blue-500"><i className="fas fa-plus text-[10px]"></i></button>
          </div>
          
          <button onClick={readAloud} className={`h-10 px-6 rounded-full flex items-center gap-3 transition-all font-black text-[10px] uppercase tracking-widest ${isReading ? 'bg-blue-600 text-white shadow-xl animate-pulse' : 'bg-slate-900 text-white hover:bg-blue-600 shadow-lg shadow-blue-500/10'}`}>
            <i className={`fas ${isReading ? 'fa-stop' : 'fa-wave-square'}`}></i> {isReading ? 'Synthesizing...' : 'Neural Voice'}
          </button>
          
          <button onClick={() => setIsDicoOpen(!isDicoOpen)} className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all ${isDicoOpen ? 'bg-slate-900 text-white shadow-2xl shadow-blue-500/20' : 'bg-white border border-slate-200 text-slate-400 hover:text-slate-900'}`}>
            <DicoInkIcon className={`w-6 h-6 ${isDicoOpen ? 'text-blue-400' : 'text-current'}`} active={isDicoOpen} />
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative">
        <aside className={`bg-white border-r border-slate-200 transition-all duration-700 ease-[cubic-bezier(0.4,0,0.2,1)] flex flex-col z-50 overflow-hidden ${isSidebarOpen ? 'w-[280px] opacity-100 translate-x-0 shadow-2xl' : 'w-0 opacity-0 -translate-x-full'}`}>
          <div className="min-w-[280px] flex flex-col h-full">
            <div className="p-4 flex gap-2 border-b border-slate-100 bg-slate-50/50">
               <button onClick={() => setSidebarTab('pages')} className={`flex-1 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all ${sidebarTab === 'pages' ? 'bg-slate-900 text-white shadow-lg' : 'text-slate-400 hover:bg-white hover:text-slate-900'}`}>Visions</button>
               <button onClick={() => setSidebarTab('index')} className={`flex-1 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all ${sidebarTab === 'index' ? 'bg-slate-900 text-white shadow-lg' : 'text-slate-400 hover:bg-white hover:text-slate-900'}`}>Structure</button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 custom-scrollbar bg-white">
              {sidebarTab === 'pages' ? (
                <div className="grid grid-cols-1 gap-5">
                  {Array.from({ length: numPages }, (_, i) => <ThumbnailItem key={i} pdfDoc={pdfDoc} pageNumber={i + 1} isActive={currentPage === i + 1} onClick={scrollToPage} />)}
                </div>
              ) : (
                <div className="space-y-1">
                  {outline.length > 0 ? (
                    outline.map((item, i) => <OutlineNode key={i} item={item} pdfDoc={pdfDoc} onNavigate={scrollToPage} />)
                  ) : (
                    <div className="flex flex-col items-center justify-center h-48 text-center px-6">
                      <i className="fas fa-project-diagram text-slate-100 text-4xl mb-4"></i>
                      <p className="text-[10px] font-bold text-slate-300 uppercase tracking-[0.2em]">Structure Unmapped</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </aside>

        <main className="flex-1 overflow-y-auto py-16 flex flex-col items-center custom-scrollbar relative bg-[#f1f5f9]/60 transition-all duration-700">
           {pageSummaries[currentPage] && (
             <div className="mb-12 max-w-3xl w-full px-8 flow-item">
                <div className="bg-white/60 backdrop-blur-xl border border-white/80 p-6 rounded-[2rem] flex gap-5 items-center shadow-sm group hover:shadow-xl transition-all duration-500">
                  <div className="w-10 h-10 bg-slate-900 rounded-2xl flex-shrink-0 flex items-center justify-center text-blue-400 shadow-lg group-hover:scale-110 transition-transform">
                    <i className="fas fa-sparkles text-sm"></i>
                  </div>
                  <div className="flex-1">
                    <span className="text-[8px] font-black uppercase text-blue-500 tracking-[0.3em] mb-1.5 block">Essence Locus p.{currentPage}</span>
                    <p className="text-[13px] font-medium text-slate-700 leading-relaxed italic">"{pageSummaries[currentPage]}"</p>
                  </div>
                </div>
             </div>
           )}
          
          <div className="max-w-full px-8 space-y-20">
            {Array.from({ length: numPages }, (_, i) => (
              <div key={i} ref={el => { pageRefs.current[i] = el; }} className="flex justify-center flow-item" style={{ animationDelay: `${i * 0.1}s` }}>
                <div className="shadow-[0_25px_80px_-20px_rgba(0,0,0,0.12)] rounded-xl overflow-hidden ring-1 ring-slate-200/50 hover:ring-blue-500/20 transition-all duration-700">
                   <PageRenderer pdfDoc={pdfDoc} pageNumber={i + 1} zoom={zoom} />
                </div>
              </div>
            ))}
          </div>
        </main>

        <aside className={`bg-white border-l border-slate-200 transition-all duration-700 ease-[cubic-bezier(0.4,0,0.2,1)] flex flex-col z-[70] shadow-2xl overflow-hidden ${isDicoOpen ? 'w-[440px] opacity-100' : 'w-0 opacity-0'}`}>
          <div className="min-w-[440px] flex flex-col h-full bg-white relative">
            <div className="p-8 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white/95 backdrop-blur-md z-10">
              <div className="flex flex-col">
                <div className="flex items-center gap-3">
                  <h3 className="text-xl font-black uppercase tracking-tight text-slate-900">DICO MIND</h3>
                  <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shadow-[0_0_10px_rgba(59,130,246,0.6)]"></div>
                </div>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-[0.3em] mt-0.5">Neural Synchrony Active</span>
              </div>
              <div className="flex gap-2">
                {(['L', 'T', 'I'] as const).map(m => (
                  <button key={m} onClick={() => {setChatMode(m); chatInstanceRef.current = null;}} className={`w-9 h-9 rounded-xl border text-[11px] font-black transition-all ${chatMode === m ? 'bg-slate-900 text-white border-slate-900 shadow-xl shadow-blue-500/20 scale-110' : 'text-slate-300 border-slate-100 hover:border-slate-300 hover:text-slate-900'}`}>{m}</button>
                ))}
              </div>
            </div>
            
            <div className="flex-1 overflow-y-auto p-10 space-y-10 bg-slate-50/10 custom-scrollbar">
              {chatHistory.map((msg, i) => (
                <div key={i} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} flow-item`}>
                  <div className={`max-w-[92%] p-7 rounded-[2rem] text-[14px] leading-relaxed transition-all shadow-sm ${msg.role === 'user' ? 'bg-slate-900 text-white rounded-br-none shadow-slate-300' : 'bg-white border border-slate-100 text-slate-700 rounded-bl-none shadow-blue-500/[0.04] ai-message-blob'}`}>
                    {msg.isThinking && <div className="text-[9px] font-black text-blue-500 uppercase tracking-[0.2em] mb-4 flex items-center gap-3"><i className="fas fa-atom animate-spin-slow text-[10px]"></i> Deep Neural Resonance:</div>}
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                    {msg.sources && (
                      <div className="mt-6 space-y-3 pt-6 border-t border-slate-50">
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Grounding Anchor:</span>
                        {msg.sources.map((s, idx) => (
                          <a key={idx} href={s.uri} target="_blank" rel="noopener noreferrer" className="block text-[11px] text-blue-500 hover:text-blue-600 transition-colors font-bold"><i className="fas fa-external-link-alt mr-3 text-[9px]"></i> {s.title || s.uri}</a>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="mt-3 text-[8px] font-bold text-slate-300 uppercase tracking-widest px-4">{msg.role === 'user' ? `Locus Anchor p.${msg.locus}` : 'Dico Resonance'}</span>
                </div>
              ))}
              {isChatLoading && (
                <div className="flex items-center gap-5 px-4 animate-pulse">
                  <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                  <div className="w-2 h-2 rounded-full bg-blue-400"></div>
                  <div className="w-2 h-2 rounded-full bg-blue-300"></div>
                  <span className="text-[10px] font-black uppercase text-blue-500 tracking-[0.4em]">Resonating...</span>
                </div>
              )}
            </div>

            <div className="p-10 border-t border-slate-100 bg-white/50 backdrop-blur-2xl">
              <div className="relative flex items-center group">
                <input value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendChatMessage()} placeholder="Query the inky soul..." className="w-full bg-slate-100/50 border border-slate-200 rounded-[1.8rem] pl-8 pr-16 py-6 text-[15px] font-medium focus:outline-none focus:ring-4 ring-blue-500/5 focus:bg-white transition-all placeholder:text-slate-400" />
                <button onClick={sendChatMessage} className="absolute right-3 w-14 h-14 bg-slate-900 text-white rounded-[1.4rem] flex items-center justify-center hover:bg-blue-600 transition-all active:scale-95 shadow-2xl shadow-blue-500/20 hover:shadow-blue-500/40">
                  <i className="fas fa-arrow-up text-lg"></i>
                </button>
              </div>
              <div className="mt-6 flex justify-between items-center px-4">
                <span className="text-[9px] font-black text-slate-300 uppercase tracking-[0.2em] italic">Dico Interface v3.5 • Neural Link Active</span>
                <button onClick={() => setChatHistory([])} className="text-[9px] font-black text-slate-400 hover:text-red-500 transition-colors uppercase tracking-[0.2em]">Purge Memory</button>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);
