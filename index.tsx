import React, { useState, useCallback, useRef, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import { GoogleGenAI, Type, Modality, Chat } from "@google/genai";
import ThumbnailItem from './components/ThumbnailItem';
import PageRenderer from './components/PageRenderer';
import { DicoManager } from './dico';
import { config as configData } from './config';

// Initialize PDF.js
const pdfjsLib = (pdfjs as any).default || pdfjs;
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;

// --- Lexicon Types ---
interface LexiconData {
  word: string;
  phonetic?: string;
  audio?: string;
  meanings: {
    partOfSpeech: string;
    definitions: {
      definition: string;
      example?: string;
    }[];
  }[];
}

// --- Selection Action Menu ---
interface SelectionMenuProps {
  position: { x: number; y: number };
  text: string;
  onListen: (text: string) => void;
  onAsk: (text: string) => void;
  onDefine: (text: string) => void;
  onClose: () => void;
}

const SelectionMenu: React.FC<SelectionMenuProps> = ({ position, text, onListen, onAsk, onDefine, onClose }) => {
  const isWord = text.trim().split(/\s+/).length === 1;
  return (
    <div 
      className="fixed z-[100] flex gap-1 p-1 bg-slate-900 dark:bg-blue-600 rounded-xl shadow-2xl animate-in fade-in zoom-in duration-200 ring-1 ring-white/10"
      style={{ left: position.x, top: position.y - 50, transform: 'translateX(-50%)' }}
    >
      <button 
        onClick={() => onListen(text)} 
        className="px-3 py-1.5 text-[10px] font-black text-white hover:bg-white/10 rounded-lg flex items-center gap-2 uppercase tracking-widest transition-all"
      >
        <i className="fas fa-play"></i> Listen
      </button>
      <div className="w-[1px] bg-white/10 my-1"></div>
      {isWord && (
        <>
          <button 
            onClick={() => onDefine(text)} 
            className="px-3 py-1.5 text-[10px] font-black text-white hover:bg-white/10 rounded-lg flex items-center gap-2 uppercase tracking-widest transition-all"
          >
            <i className="fas fa-search"></i> Define
          </button>
          <div className="w-[1px] bg-white/10 my-1"></div>
        </>
      )}
      <button 
        onClick={() => onAsk(text)} 
        className="px-3 py-1.5 text-[10px] font-black text-white hover:bg-white/10 rounded-lg flex items-center gap-2 uppercase tracking-widest transition-all"
      >
        <i className="fas fa-brain"></i> Ask
      </button>
    </div>
  );
};

// --- Lexicon Popup (The Definitor) ---
const LexiconPopup: React.FC<{ data: LexiconData; position: { x: number; y: number }; onClose: () => void }> = ({ data, position, onClose }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  
  const playAudio = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (data.audio) {
      if (!audioRef.current) audioRef.current = new Audio(data.audio);
      audioRef.current.play().catch(err => console.error("Audio playback failed", err));
    }
  };

  return (
    <div 
      className="lexicon-popup fixed z-[100] w-[340px] max-h-[450px] overflow-y-auto bg-white dark:bg-slate-900 rounded-2xl shadow-[0_30px_70px_rgba(0,0,0,0.4)] border border-slate-200 dark:border-slate-800 p-6 pt-5 animate-in fade-in slide-in-from-top-2 duration-300 select-none custom-scrollbar glass"
      style={{ 
        left: `${position.x}px`, 
        top: `${position.y}px`, 
        transform: 'translateX(-50%) translateY(12px)' 
      }}
    >
      <div className="absolute -top-2 left-1/2 -translate-x-1/2 w-4 h-4 bg-white dark:bg-slate-900 rotate-45 border-l border-t border-slate-200 dark:border-slate-800"></div>

      <div className="flex items-center justify-between mb-4 relative z-10">
        <div className="flex items-center gap-3">
          <h4 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight capitalize">{data.word}</h4>
          {data.audio && (
            <button onClick={playAudio} className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-blue-500 transition-all border border-slate-200 dark:border-slate-700">
              <i className="fas fa-volume-up text-[10px]"></i>
            </button>
          )}
        </div>
        <button onClick={onClose} className="text-slate-300 hover:text-slate-600 dark:hover:text-white transition-colors p-1">
          <i className="fas fa-times text-xs"></i>
        </button>
      </div>

      <div className="space-y-6 relative z-10">
        {data.meanings.slice(0, 3).map((meaning, mIdx) => (
          <div key={mIdx} className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-[9px] font-black uppercase tracking-[0.25em] text-blue-500/80">{meaning.partOfSpeech}</span>
              <div className="h-[1px] flex-1 bg-slate-100 dark:bg-slate-800"></div>
            </div>
            {meaning.definitions.slice(0, 2).map((def, dIdx) => (
              <div key={dIdx} className="space-y-1.5">
                <p className="text-[14px] text-slate-700 dark:text-slate-300 leading-relaxed font-medium">{def.definition}</p>
                {def.example && <p className="text-[13px] text-slate-400 italic leading-relaxed pl-3 border-l-2 border-slate-100 dark:border-slate-800">"{def.example}"</p>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

// --- Structure Node Component ---
const OutlineNode: React.FC<{ item: any; pdfDoc: any; onNavigate: (page: number) => void; level?: number }> = ({ item, pdfDoc, onNavigate, level = 0 }) => {
  const [isOpen, setIsOpen] = useState(level === 0);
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
      } catch (err) { console.error("Nav failed", err); }
    }
    if (hasChildren) setIsOpen(!isOpen);
  };

  return (
    <div className="flex flex-col animate-in slide-in-from-left-2 duration-300">
      <div 
        onClick={handleClick} 
        className={`flex items-center gap-4 p-3.5 mx-2 rounded-2xl cursor-pointer transition-all hover:bg-blue-500/10 dark:hover:bg-blue-400/10 group relative overflow-hidden active:scale-[0.98] ${level > 0 ? 'ml-6' : ''}`}
      >
        <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-blue-500 rounded-full opacity-0 group-hover:opacity-100 transition-opacity" />
        
        <div className="w-5 flex items-center justify-center shrink-0">
          {hasChildren ? (
            <i className={`fas fa-caret-right text-sm transition-transform duration-500 ${isOpen ? 'rotate-90 text-blue-500' : 'text-slate-300 dark:text-slate-700 group-hover:text-blue-400'}`}></i>
          ) : (
            <div className="w-2 h-2 rounded-full bg-slate-100 dark:bg-slate-800 group-hover:bg-blue-500/50 transition-colors" />
          )}
        </div>
        
        <span className="text-[11px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-wider truncate flex-1 group-hover:text-slate-900 dark:group-hover:text-slate-100 transition-colors">
          {item.title}
        </span>
      </div>
      
      {isOpen && hasChildren && (
        <div className="ml-10 border-l-2 border-slate-100 dark:border-slate-800/40 pl-2 mt-1 space-y-0.5">
          {item.items.map((sub: any, i: number) => (
            <OutlineNode key={i} item={sub} pdfDoc={pdfDoc} onNavigate={onNavigate} level={level + 1} />
          ))}
        </div>
      )}
    </div>
  );
};

// --- Icons ---
const DicoInkIcon = ({ className, active }: { className?: string, active?: boolean }) => (
  <div className={`relative flex items-center justify-center ${className} ${active ? 'inky-soul-glow' : ''}`}>
    <svg viewBox="0 0 24 24" className="w-full h-full transition-all duration-700" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 2C12 2 4 10 4 15C4 19.4183 7.58172 23 12 23C16.4183 23 20 19.4183 20 15C20 10 12 2 12 2Z" fill="currentColor" fillOpacity={active ? "0.3" : "0.05"}/>
      <path d="M12 4C12 4 6 11 6 15C6 18.3137 8.68629 21 12 21C15.3137 21 18 18.3137 18 15C18 11 12 4 12 4Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="12" cy="15" r="2" fill="currentColor" className={active ? 'animate-pulse' : ''} />
    </svg>
  </div>
);

// --- Main App Component ---
const App: React.FC = () => {
  const [pdfDoc, setPdfDoc] = useState<any | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1.5); // Default to 150% as requested
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDicoOpen, setIsDicoOpen] = useState(true);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [outline, setOutline] = useState<any[]>([]);
  const [sidebarTab, setSidebarTab] = useState<'pages' | 'index'>('pages');
  const [chatMode, setChatMode] = useState<'Pulse' | 'Depth' | 'Global'>('Pulse');
  const [chatHistory, setChatHistory] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<{ text: string; pos: { x: number; y: number } } | null>(null);
  const [selectionLexicon, setSelectionLexicon] = useState<{ data: LexiconData; pos: { x: number; y: number } } | null>(null);
  
  const dicoManager = useRef<DicoManager>(new DicoManager());
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.body.classList.remove('dark');
    }
  }, [isDarkMode]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatHistory, isChatLoading]);

  const handleSelection = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setTimeout(() => { 
        if (!window.getSelection()?.toString().trim()) {
          setSelectionMenu(null);
        }
      }, 150);
      return;
    }
    const text = selection.toString().trim();
    if (text.length < 1) return;
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    setSelectionMenu({ text, pos: { x: rect.left + rect.width / 2, y: rect.top + window.scrollY } });
  }, []);

  useEffect(() => {
    document.addEventListener('mouseup', handleSelection);
    return () => document.removeEventListener('mouseup', handleSelection);
  }, [handleSelection]);

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    setPdfDoc(pdf);
    setNumPages(pdf.numPages);
    setOutline((await pdf.getOutline()) || []);
    setChatHistory([{ role: 'ai', text: "Neural resonance established. I am Dico. How shall we traverse this depth?" }]);
  };

  const handleModeChange = (mode: 'Pulse' | 'Depth' | 'Global') => {
    setChatMode(mode);
    dicoManager.current = new DicoManager();
  };

  const sendChatMessage = async () => {
    if (!chatInput.trim() || isChatLoading) return;
    const prompt = chatInput;
    setChatInput('');
    setChatHistory(prev => [...prev, { role: 'user', text: prompt, locus: currentPage }]);
    setIsChatLoading(true);

    try {
      const internalMode = chatMode === 'Pulse' ? 'L' : chatMode === 'Depth' ? 'T' : 'I';
      const chat = await dicoManager.current.getChat(internalMode);
      const page = await pdfDoc.getPage(currentPage);
      const content = await page.getTextContent();
      const text = content.items.map((item: any) => item.str).join(' ');
      const contextPrompt = `[Page ${currentPage}] [Context: ${text.slice(0, 2500)}] Query: ${prompt}`;
      const res = await chat.sendMessage({ message: contextPrompt });
      setChatHistory(prev => [...prev, { role: 'ai', text: res.text }]);
    } catch (e) { console.error(e); }
    finally { setIsChatLoading(false); }
  };

  const scrollToPage = (p: number) => {
    setCurrentPage(p);
    pageRefs.current[p - 1]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleListen = (text: string) => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    }
    setSelectionMenu(null);
  };

  const handleAsk = (text: string) => {
    setChatInput(`Explain this: "${text}"`);
    setSelectionMenu(null);
    setIsDicoOpen(true);
  };

  const handleDefine = async (text: string) => {
    const word = text.toLowerCase().replace(/[.,!?;:()"]/g, '');
    try {
      const response = await fetch(`${configData.apis.dictionary}${word}`);
      if (!response.ok) throw new Error('Definition not found');
      const data = await response.json();
      const entry = data[0];
      
      // Attempt to find a valid audio URL in the response
      let audioUrl = "";
      if (entry.phonetics && Array.isArray(entry.phonetics)) {
        const audioEntry = entry.phonetics.find((p: any) => p.audio && p.audio.length > 0);
        if (audioEntry) audioUrl = audioEntry.audio;
      }

      setSelectionLexicon({
        data: {
          word: entry.word,
          phonetic: entry.phonetic || entry.phonetics?.find((p: any) => p.text)?.text,
          audio: audioUrl,
          meanings: entry.meanings
        },
        pos: selectionMenu?.pos || { x: 0, y: 0 }
      });
    } catch (e) {
      console.warn("Dictionary retrieval failed", e);
      setChatHistory(prev => [...prev, { role: 'user', text: `Explain what "${text}" means.`, locus: currentPage }]);
      setIsDicoOpen(true);
    }
    setSelectionMenu(null);
  };

  if (!pdfDoc) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 transition-all">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(59,130,246,0.06)_0%,transparent_70%)] animate-pulse" />
        <div className="w-full max-w-lg p-12 text-center space-y-12 animate-in fade-in zoom-in duration-1000 relative z-10">
          <div className="flex flex-col items-center gap-6">
            <div className="w-24 h-24 bg-slate-900 dark:bg-blue-600 rounded-[2rem] flex items-center justify-center text-blue-400 dark:text-white shadow-2xl ring-1 ring-white/10">
              <DicoInkIcon className="w-14 h-14" active />
            </div>
            <div className="space-y-2">
              <h1 className="text-6xl font-black tracking-tighter text-slate-900 dark:text-white uppercase">READAI</h1>
              <p className="text-slate-400 font-black uppercase tracking-[0.5em] text-[9px]">Neural Reader Interface</p>
            </div>
          </div>
          <label className="block w-full cursor-pointer group">
            <input type="file" accept="application/pdf" onChange={onFileChange} className="hidden" />
            <div className="border border-slate-200 dark:border-slate-800 rounded-[3rem] p-20 bg-white dark:bg-slate-900 transition-all group-hover:border-blue-500 group-hover:shadow-2xl shadow-xl">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-[0.3em] group-hover:text-slate-900 dark:group-hover:text-white transition-colors">Initialize Neural Link</span>
            </div>
          </label>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen bg-slate-50 dark:bg-slate-950 transition-colors duration-500 overflow-hidden">
      <header className="h-[64px] bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-8 flex items-center justify-between z-[60] shadow-sm glass">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3 cursor-pointer group" onClick={() => setPdfDoc(null)}>
            <div className="w-9 h-9 bg-slate-900 dark:bg-blue-600 rounded-xl flex items-center justify-center transition-all group-hover:scale-105">
              <DicoInkIcon className="w-6 h-6 text-blue-400 dark:text-white" active={isChatLoading} />
            </div>
            <span className="text-base font-black text-slate-900 dark:text-white uppercase tracking-tight">READAI</span>
          </div>
          <div className="h-5 w-[1px] bg-slate-200 dark:bg-slate-700" />
          <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className={`text-[10px] font-black uppercase tracking-widest transition-colors ${isSidebarOpen ? 'text-blue-500' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}>Navigator</button>
        </div>

        <div className="flex items-center gap-6">
          <div className="hidden md:flex flex-col items-center gap-1.5 w-64">
            <div className="flex justify-between w-full text-[9px] font-black uppercase tracking-widest text-slate-400">
              <span>Page {currentPage} of {numPages}</span>
              <span className="text-blue-500">{numPages - currentPage} left</span>
            </div>
            <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border border-slate-200/50 dark:border-slate-700/50">
              <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${(currentPage/numPages)*100}%` }}></div>
            </div>
          </div>

          <div className="flex items-center bg-slate-100/50 dark:bg-slate-800/50 rounded-xl p-1 border border-slate-200/50 dark:border-slate-700/50">
             <button onClick={() => setZoom(z => Math.max(0.5, z-0.1))} className="w-8 h-8 flex items-center justify-center hover:bg-white dark:hover:bg-slate-700 rounded-lg transition-all text-slate-400 hover:text-blue-500"><i className="fas fa-minus text-[10px]"></i></button>
             <span className="w-12 text-center text-[11px] font-black tracking-tighter dark:text-slate-300">{Math.round(zoom * 100)}%</span>
             <button onClick={() => setZoom(z => Math.min(3, z+0.1))} className="w-8 h-8 flex items-center justify-center hover:bg-white rounded-lg transition-all text-slate-400 hover:text-blue-500"><i className="fas fa-plus text-[10px]"></i></button>
          </div>

          <div className="flex gap-2">
            <button onClick={() => setIsDarkMode(!isDarkMode)} className="w-10 h-10 rounded-xl flex items-center justify-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-blue-500 transition-all">
              <i className={`fas ${isDarkMode ? 'fa-sun' : 'fa-moon'}`}></i>
            </button>
            <button onClick={() => setIsDicoOpen(!isDicoOpen)} className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all ${isDicoOpen ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xl shadow-blue-500/20' : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}>
              <DicoInkIcon className="w-6 h-6" active={isDicoOpen} />
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative">
        <aside className={`bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-all duration-500 overflow-hidden z-20 ${isSidebarOpen ? 'w-[320px]' : 'w-0'}`}>
          <div className="min-w-[320px] p-4 flex flex-col h-full bg-slate-50/30 dark:bg-slate-950/30">
            <div className="flex gap-2 mb-6 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl border border-slate-200/50 dark:border-slate-700/50">
              <button onClick={() => setSidebarTab('pages')} className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${sidebarTab === 'pages' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-md' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`}>Visuals</button>
              <button onClick={() => setSidebarTab('index')} className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${sidebarTab === 'index' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-md' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`}>Outline</button>
            </div>
            
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-1">
              {sidebarTab === 'pages' ? (
                <div className="space-y-4 pb-10">
                  {Array.from({ length: numPages }, (_, i) => <ThumbnailItem key={i} pdfDoc={pdfDoc} pageNumber={i + 1} isActive={currentPage === i + 1} onClick={scrollToPage} />)}
                </div>
              ) : (
                <div className="space-y-1 pb-10">
                  <div className="px-3 py-4 mb-2 flex items-center justify-between border-b border-slate-200/50 dark:border-slate-800/50 mx-2">
                    <h4 className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-[0.3em]">Document Architecture</h4>
                    <i className="fas fa-fingerprint text-[10px] text-blue-500/30"></i>
                  </div>
                  {outline.length > 0 ? (
                    <div className="space-y-0.5">{outline.map((item, i) => (<OutlineNode key={i} item={item} pdfDoc={pdfDoc} onNavigate={scrollToPage} />))}</div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-20 opacity-30 text-center"><i className="fas fa-compass text-3xl mb-4"></i><p className="text-[10px] font-bold uppercase tracking-widest">No structural data</p></div>
                  )}
                </div>
              )}
            </div>
          </div>
        </aside>

        <main onScroll={(e) => {
          const container = e.currentTarget;
          const scrollPos = container.scrollTop;
          let closestPage = 1;
          let minDiff = Infinity;
          pageRefs.current.forEach((ref, idx) => {
            if (ref) {
              const diff = Math.abs(ref.offsetTop - scrollPos - 120);
              if (diff < minDiff) { minDiff = diff; closestPage = idx + 1; }
            }
          });
          if (closestPage !== currentPage) setCurrentPage(closestPage);
        }} className="flex-1 overflow-y-auto py-16 flex flex-col items-center bg-[#f1f5f9]/60 dark:bg-slate-950/50 custom-scrollbar relative scroll-smooth">
          <div className="space-y-24 px-8 pb-32 w-full max-w-5xl flex flex-col items-center">
            {Array.from({ length: numPages }, (_, i) => (
              <div key={i} ref={el => { pageRefs.current[i] = el; }} className="transition-all duration-700 transform will-change-transform">
                <PageRenderer pdfDoc={pdfDoc} pageNumber={i + 1} zoom={zoom} isDarkMode={isDarkMode} />
              </div>
            ))}
          </div>
        </main>

        <aside className={`bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 transition-all duration-500 overflow-hidden z-20 ${isDicoOpen ? 'w-[440px]' : 'w-0'}`}>
          <div className="min-w-[440px] h-full flex flex-col">
            <div className="p-8 border-b border-slate-100 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10 flex justify-between items-center glass">
              <div><h3 className="text-xl font-black uppercase tracking-tight text-slate-900 dark:text-white">DICO MIND</h3><p className="text-[9px] font-bold text-slate-400 dark:text-slate-600 uppercase tracking-[0.3em] mt-1">Neural Sync Active</p></div>
              <div className="flex gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl">
                {(['Pulse', 'Depth', 'Global'] as const).map(m => (
                  <button key={m} onClick={() => handleModeChange(m)} className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all ${chatMode === m ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}>{m}</button>
                ))}
              </div>
            </div>
            
            <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-8 space-y-10 custom-scrollbar bg-slate-50/20 dark:bg-slate-950/20">
              {chatHistory.map((msg, i) => (
                <div key={i} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} flow-item`}>
                  <div className={`max-w-[88%] p-7 rounded-[2rem] text-[14px] leading-relaxed transition-all ${msg.role === 'user' ? 'bg-slate-900 dark:bg-blue-600 text-white rounded-br-none shadow-xl' : 'bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-bl-none shadow-sm ai-message-blob'}`}>
                    <div className="whitespace-pre-wrap font-medium">{msg.text}</div>
                  </div>
                  <span className="mt-2 text-[8px] font-black text-slate-300 dark:text-slate-700 uppercase tracking-widest px-4">{msg.role === 'user' ? `Locus p.${msg.locus}` : 'Dico Resonance'}</span>
                </div>
              ))}
              {isChatLoading && (
                <div className="flex items-center gap-4 px-4 animate-pulse">
                  <div className="flex gap-1.5"><div className="w-1.5 h-1.5 bg-blue-500 rounded-full"></div><div className="w-1.5 h-1.5 bg-blue-400 rounded-full"></div><div className="w-1.5 h-1.5 bg-blue-300 rounded-full"></div></div>
                  <span className="text-[10px] font-black text-blue-500 tracking-[0.4em] uppercase">Resonating</span>
                </div>
              )}
            </div>
            
            <div className="p-8 border-t border-slate-100 bg-white/50 dark:bg-slate-900/50 backdrop-blur-xl">
              <div className="relative group">
                <input value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendChatMessage()} placeholder="Query the inky soul..." className="w-full bg-slate-100/80 dark:bg-slate-800/80 border-none rounded-[1.8rem] pl-8 pr-16 py-6 text-[15px] focus:ring-2 ring-blue-500/20 transition-all font-medium placeholder:text-slate-400 text-slate-900 dark:text-white" />
                <button onClick={sendChatMessage} className="absolute right-3 top-3 w-12 h-12 bg-slate-900 dark:bg-blue-600 text-white rounded-[1.4rem] hover:bg-blue-600 transition-all flex items-center justify-center shadow-lg shadow-blue-500/20 active:scale-95"><i className="fas fa-arrow-up text-lg"></i></button>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {selectionMenu && (
        <SelectionMenu 
          position={selectionMenu.pos} 
          text={selectionMenu.text} 
          onListen={handleListen}
          onAsk={handleAsk}
          onDefine={handleDefine}
          onClose={() => setSelectionMenu(null)}
        />
      )}

      {selectionLexicon && (
        <LexiconPopup 
          data={selectionLexicon.data} 
          position={selectionLexicon.pos} 
          onClose={() => setSelectionLexicon(null)} 
        />
      )}
    </div>
  );
};

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);
