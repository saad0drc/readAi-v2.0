import React, { useEffect, useRef, useState } from 'react';

interface ThumbnailItemProps {
  pdfDoc: any;
  pageNumber: number;
  isActive: boolean;
  onClick: (page: number) => void;
}

const ThumbnailItem: React.FC<ThumbnailItemProps> = ({ pdfDoc, pageNumber, isActive, onClick }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setIsVisible(true);
      },
      { rootMargin: '200px' }
    );
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible || !pdfDoc) return;

    const renderThumbnail = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 0.2 });
        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext('2d');
        if (context) {
          canvas.height = viewport.height;
          canvas.width = viewport.width;
          await page.render({ canvasContext: context, viewport }).promise;
        }
      } catch (err) {
        console.error("Thumbnail render error", err);
      }
    };

    renderThumbnail();
  }, [isVisible, pdfDoc, pageNumber]);

  return (
    <div 
      ref={containerRef}
      onClick={() => onClick(pageNumber)}
      className={`group flex flex-col items-center gap-2 p-3 cursor-pointer transition-all rounded-xl ${isActive ? 'bg-blue-50 dark:bg-blue-900/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}
    >
      <div className="relative">
        <div className={`border-2 transition-all rounded overflow-hidden ${isActive ? 'border-blue-600 shadow-xl scale-105' : 'border-transparent shadow-sm group-hover:border-slate-300 dark:group-hover:border-slate-600'}`}>
          <canvas ref={canvasRef} className="block w-24 bg-white dark:bg-slate-800" />
        </div>
        <div className={`absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black shadow-lg ${isActive ? 'bg-blue-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
          {pageNumber}
        </div>
      </div>
    </div>
  );
};

export default ThumbnailItem;