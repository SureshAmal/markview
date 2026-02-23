'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import { Mermaid } from 'mdx-mermaid/Mermaid';
import { open } from '@tauri-apps/plugin-dialog';
import { CopyToClipboard } from 'react-copy-to-clipboard';
import { Check, Copy } from 'lucide-react';

function CodeBlock({ children, className, theme }: { children: React.ReactNode; className?: string; theme: Theme }) {
  const [copied, setCopied] = useState(false);
  const text = String(children).replace(/\n$/, '');
  const match = /language-(\w+)/.exec(className || '');

  if (match && match[1] === 'mermaid') {
    // Map our app themes to mermaid themes
    const isDark = ['dark', 'ocean', 'forest', 'sunset', 'purple', 'midnight'].includes(theme);
    return (
      <div className={isDark ? "mermaid-dark" : "mermaid-light"}>
        <Mermaid chart={text} />
        <style>{`
          .mermaid-dark svg { filter: invert(0.8) hue-rotate(180deg); }
        `}</style>
      </div>
    );
  }

  const isInline = !className?.includes('language-');

  if (isInline) {
    return <code className={className}>{children}</code>;
  }

  const handleCopy = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div style={{ position: 'relative' }} className="group">
      <div 
        className="opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ 
          position: 'absolute', 
          right: '0.5rem', 
          top: '0.5rem',
          opacity: 0,
          transition: 'opacity 0.2s'
        }}
      >
        <CopyToClipboard text={text} onCopy={handleCopy}>
          <button 
            style={{ 
              background: 'var(--card-bg)', 
              border: '1px solid var(--card-border)', 
              color: 'var(--text-secondary)',
              borderRadius: '0.375rem',
              padding: '0.25rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            title="Copy code"
          >
            {copied ? <Check size={16} className="text-green-500" /> : <Copy size={16} />}
          </button>
        </CopyToClipboard>
      </div>
      <pre>
        <code className={className}>
          {children}
        </code>
      </pre>
      <style>{`
        div:hover > div { opacity: 1 !important; }
      `}</style>
    </div>
  );
}

interface MarkdownFile {
  id: string;
  name: string;
  content: string;
}

type Theme = 'light' | 'dark' | 'ocean' | 'forest' | 'sunset' | 'purple' | 'midnight';

const themes: { value: Theme; label: string; color: string }[] = [
  { value: 'light', label: 'Light', color: '#ffffff' },
  { value: 'dark', label: 'Dark', color: '#0f172a' },
  { value: 'ocean', label: 'Ocean', color: '#0c1929' },
  { value: 'forest', label: 'Forest', color: '#1a2e1a' },
  { value: 'sunset', label: 'Sunset', color: '#2d1f1f' },
  { value: 'purple', label: 'Purple', color: '#1a1428' },
  { value: 'midnight', label: 'Midnight', color: '#0a0a12' },
];

function Tooltip({ children, text }: { children: React.ReactNode; text: string }) {
  return (
    <div style={{ position: 'relative', display: 'inline-flex' }}>
      {children}
      <span
        style={{
          position: 'absolute',
          left: '100%',
          top: '50%',
          transform: 'translateY(-50%)',
          marginLeft: '8px',
          background: 'var(--foreground)',
          color: 'var(--background)',
          padding: '4px 8px',
          borderRadius: '4px',
          fontSize: '12px',
          whiteSpace: 'nowrap',
          opacity: 0,
          pointerEvents: 'none',
          transition: 'opacity 0.2s',
          zIndex: 1000,
        }}
        className="tooltip-text"
      >
        {text}
      </span>
      <style>{`
        div:hover .tooltip-text {
          opacity: 1;
        }
      `}</style>
    </div>
  );
}

function CommandPalette({
  isOpen,
  onClose,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!isOpen) return null;

  return (
    <>
      <div
        onClick={onClose}
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.5)',
          zIndex: 999,
        }}
      />
      <div
        style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 1000,
        }}
      >
        {children}
      </div>
    </>
  );
}

export default function Home() {
  const [files, setFiles] = useState<MarkdownFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [theme, setTheme] = useState<Theme>('light');
  const [searchQuery, setSearchQuery] = useState('');
  const [themeSearchQuery, setThemeSearchQuery] = useState('');
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [themeIndex, setThemeIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const themeInputRef = useRef<HTMLInputElement>(null);

  const filteredThemes = useMemo(() => {
    if (!themeSearchQuery) return themes;
    return themes.filter((t) => t.label.toLowerCase().includes(themeSearchQuery.toLowerCase()));
  }, [themeSearchQuery]);

  // Load saved theme on mount
  useEffect(() => {
    const savedTheme = localStorage.getItem('markview-theme') as Theme | null;
    if (savedTheme && themes.some(t => t.value === savedTheme)) {
      setTheme(savedTheme);
    }
  }, []);

  // Save theme when it changes
  useEffect(() => {
    localStorage.setItem('markview-theme', theme);
  }, [theme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.altKey && e.key === 't') {
        e.preventDefault();
        setShowThemeModal(true);
        setThemeSearchQuery('');
        setThemeIndex(themes.findIndex(t => t.value === theme));
        setTimeout(() => themeInputRef.current?.focus(), 50);
      }
      if (showThemeModal) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setThemeIndex(prev => (prev + 1) % filteredThemes.length);
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setThemeIndex(prev => (prev - 1 + filteredThemes.length) % filteredThemes.length);
        }
        if (e.key === 'Enter' && filteredThemes.length > 0) {
          e.preventDefault();
          setTheme(filteredThemes[themeIndex].value);
          setShowThemeModal(false);
        }
      }
      if (e.key === 'Escape') {
        setShowThemeModal(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showThemeModal, themeIndex, theme, filteredThemes]);

  const loadFileFromPath = useCallback(async (filePath: string) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const fileData = await invoke<{ name: string; content: string }>('read_markdown_file', { path: filePath });
      
      const newFile: MarkdownFile = {
        id: `${fileData.name}-${Date.now()}-${Math.random()}`,
        name: fileData.name,
        content: fileData.content,
      };
      setFiles(prev => {
        const existingNames = new Set(prev.map(f => f.name));
        if (existingNames.has(fileData.name)) return prev;
        return [...prev, newFile];
      });
      setSelectedFile(fileData.name);
    } catch (err) {
      console.error('Failed to read file:', err);
    }
  }, []);

  const loadFolderFromPath = useCallback(async (folderPath: string) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const filesData = await invoke<{ name: string; content: string }[]>('read_markdown_dir', { path: folderPath });
      
      const newFiles: MarkdownFile[] = filesData.map(f => ({
        id: `${f.name}-${Date.now()}-${Math.random()}`,
        name: f.name,
        content: f.content,
      }));
      
      if (newFiles.length > 0) {
        setFiles(prev => {
          const existingNames = new Set(prev.map(f => f.name));
          const unique = newFiles.filter(f => !existingNames.has(f.name));
          return [...prev, ...unique];
        });
        if (newFiles.length > 0 && !selectedFile) {
          setSelectedFile(newFiles[0].name);
        }
      }
    } catch (err) {
      console.error('Failed to read folder:', err);
    }
  }, [selectedFile]);

  useEffect(() => {
    const loadInitialArgs = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const paths = await invoke<string[]>('get_cli_args');
        for (const path of paths) {
          if (path.endsWith('.md') || path.endsWith('.markdown')) {
            await loadFileFromPath(path);
          } else {
            await loadFolderFromPath(path);
          }
        }
      } catch (err) {
        console.log('Not running in Tauri, skipping initial args');
      }
    };
    loadInitialArgs();
  }, [loadFileFromPath, loadFolderFromPath]);

  const filteredFiles = useMemo(() => {
    if (!searchQuery) return files;
    return files.filter((f) => f.name.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [files, searchQuery]);

  const handleFileUpload = useCallback((uploadedFiles: FileList | null) => {
    if (!uploadedFiles) return;
    
    const markdownFiles: MarkdownFile[] = [];
    const fileReadPromises: Promise<void>[] = [];

    Array.from(uploadedFiles).forEach((file) => {
      if (file.name.endsWith('.md') || file.name.endsWith('.markdown')) {
        const promise = new Promise<void>((resolve) => {
          const reader = new FileReader();
          reader.onload = (e) => {
            markdownFiles.push({
              id: `${file.name}-${Date.now()}-${Math.random()}`,
              name: file.name,
              content: e.target?.result as string,
            });
            resolve();
          };
          reader.readAsText(file);
        });
        fileReadPromises.push(promise);
      }
    });

    Promise.all(fileReadPromises).then(() => {
      if (markdownFiles.length > 0) {
        setFiles((prev) => {
          const existingNames = new Set(prev.map(f => f.name));
          const newFiles = markdownFiles.filter(f => !existingNames.has(f.name));
          return [...prev, ...newFiles];
        });
        if (!selectedFile && markdownFiles.length > 0) {
          setSelectedFile(markdownFiles[0].name);
        }
      }
    });
  }, [selectedFile]);

  const handleFolderUpload = useCallback((items: FileList | null) => {
    if (!items) return;
    
    const markdownFiles: MarkdownFile[] = [];
    const fileReadPromises: Promise<void>[] = [];
    const seenPaths = new Set<string>();

    Array.from(items).forEach((file) => {
      if (file.name.endsWith('.md') || file.name.endsWith('.markdown')) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const path = (file as any).webkitRelativePath || file.name;
        if (seenPaths.has(path)) return;
        seenPaths.add(path);
        
        const parts = path.split('/').slice(1);
        const fileName = parts[parts.length - 1];
        const folders = parts.slice(0, -1);
        const maxFolders = folders.slice(-2);
        const displayName = [...maxFolders, fileName].join('/');
        
        const promise = new Promise<void>((resolve) => {
          const reader = new FileReader();
          reader.onload = (e) => {
            markdownFiles.push({
              id: `${displayName || file.name}-${Date.now()}-${Math.random()}`,
              name: displayName || file.name,
              content: e.target?.result as string,
            });
            resolve();
          };
          reader.readAsText(file);
        });
        fileReadPromises.push(promise);
      }
    });

    Promise.all(fileReadPromises).then(() => {
      if (markdownFiles.length > 0) {
        setFiles((prev) => {
          const existingNames = new Set(prev.map(f => f.name));
          const newFiles = markdownFiles.filter(f => !existingNames.has(f.name));
          return [...prev, ...newFiles];
        });
        if (!selectedFile && markdownFiles.length > 0) {
          setSelectedFile(markdownFiles[0].name);
        }
      }
    });
  }, [selectedFile]);

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const selected = await open({
        multiple: true,
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
      });
      if (selected) {
        const paths = Array.isArray(selected) ? selected : [selected];
        for (const path of paths) {
          await loadFileFromPath(path);
        }
      }
    } catch {
      handleFileUpload(e.target.files);
    }
  };

  const handleFolderInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const selected = await open({
        directory: true,
      });
      if (selected && typeof selected === 'string') {
        await loadFolderFromPath(selected);
      }
    } catch {
      handleFolderUpload(e.target.files);
    }
  };

  const selectedContent = files.find((f) => f.name === selectedFile)?.content || '';

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const items = e.dataTransfer.items;
    if (items) {
      const droppedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) droppedFiles.push(file);
        }
      }
      if (droppedFiles.length > 0) {
        const dt = new DataTransfer();
        for (let i = 0; i < droppedFiles.length; i++) {
          dt.items.add(droppedFiles[i]);
        }
        handleFileUpload(dt.files);
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const currentTheme = themes.find((t) => t.value === theme);

  return (
    <div 
      data-theme={theme}
      style={{ 
        background: 'var(--background)', 
        color: 'var(--foreground)', 
        height: '100vh', 
        display: 'flex', 
        flexDirection: 'column',
        overflow: 'hidden'
      }}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    >
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <aside style={{
          width: '260px',
          background: 'var(--card-bg)',
          borderRight: '1px solid var(--card-border)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0
        }}>
          <div style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <Tooltip text="Upload Files">
                <label style={{ 
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0.5rem',
                  borderRadius: '0.375rem',
                  cursor: 'pointer',
                  background: 'var(--primary)',
                  color: 'var(--background)',
                  transition: 'opacity 0.2s'
                }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  <input
                    type="file"
                    multiple
                    accept=".md,.markdown"
                    onChange={handleFileInput}
                    style={{ display: 'none' }}
                  />
                </label>
              </Tooltip>

              <Tooltip text="Upload Folder">
                <label style={{ 
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0.5rem',
                  borderRadius: '0.375rem',
                  cursor: 'pointer',
                  background: 'var(--code-bg)',
                  color: 'var(--foreground)',
                  border: '1px solid var(--card-border)',
                  transition: 'opacity 0.2s'
                }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                    <line x1="12" y1="11" x2="12" y2="17" />
                    <line x1="9" y1="14" x2="15" y2="14" />
                  </svg>
                  <input
                    type="file"
                    {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                    multiple
                    onChange={handleFolderInput}
                    style={{ display: 'none' }}
                  />
                </label>
              </Tooltip>
            </div>

            <div style={{ position: 'relative' }}>
              <svg 
                width="14" 
                height="14" 
                viewBox="0 0 24 24" 
                fill="none" 
                stroke="currentColor" 
                strokeWidth="2"
                style={{ 
                  position: 'absolute', 
                  left: '0.5rem', 
                  top: '50%', 
                  transform: 'translateY(-50%)',
                  color: 'var(--text-secondary)',
                  pointerEvents: 'none'
                }}
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search files..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.5rem 0.5rem 2rem',
                  borderRadius: '0.375rem',
                  border: '1px solid var(--card-border)',
                  background: 'var(--background)',
                  color: 'var(--foreground)',
                  fontSize: '0.875rem',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <button
              onClick={() => setShowThemeModal(true)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0.5rem 0.625rem',
                borderRadius: '0.375rem',
                border: '1px solid var(--card-border)',
                background: 'var(--background)',
                color: 'var(--foreground)',
                cursor: 'pointer',
                fontSize: '0.8125rem'
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '3px',
                    background: currentTheme?.color,
                    border: '1px solid var(--card-border)'
                  }}
                />
                {currentTheme?.label}
              </span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>

          {files.length > 0 && (
            <>
              <div style={{ padding: '0.5rem 0.75rem', borderTop: '1px solid var(--card-border)' }}>
                <h2 style={{ fontSize: '0.75rem', fontWeight: 600, margin: 0, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Files ({filteredFiles.length})
                </h2>
              </div>
              <ul style={{ listStyle: 'none', margin: 0, padding: '0 0.5rem 0.5rem', overflow: 'auto', flex: 1 }}>
                {filteredFiles.map((file) => (
                  <li key={file.id}>
                    <button
                      onClick={() => setSelectedFile(file.name)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '0.5rem 0.625rem',
                        border: 'none',
                        borderRadius: '0.25rem',
                        cursor: 'pointer',
                        fontSize: '0.8125rem',
                        background: selectedFile === file.name ? 'var(--primary)' : 'transparent',
                        color: selectedFile === file.name ? 'var(--background)' : 'var(--foreground)',
                        transition: 'background 0.15s',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {file.name}
                    </button>
                  </li>
                ))}
                {filteredFiles.length === 0 && (
                  <li style={{ padding: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.8125rem', textAlign: 'center' }}>
                    No matching files
                  </li>
                )}
              </ul>
            </>
          )}
        </aside>

        <main style={{ flex: 1, overflow: 'auto', padding: '1.5rem 2rem' }}>
          {selectedContent ? (
            <article className="markdown-content" style={{ maxWidth: '800px', margin: '0 auto' }}>
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw]}
                components={{
                  code(props) {
                    const { children, className, node, ...rest } = props;
                    return <CodeBlock theme={theme} className={className} {...rest}>{children}</CodeBlock>;
                  },
                  pre(props) {
                    return <>{props.children}</>; // remove the <pre> wrapper as it's added inside CodeBlock
                  }
                }}
              >
                {selectedContent}
              </ReactMarkdown>
            </article>
          ) : (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              color: 'var(--text-secondary)'
            }}>
              <svg 
                width="64" 
                height="64" 
                viewBox="0 0 24 24" 
                fill="none" 
                stroke="currentColor" 
                strokeWidth="1.5"
                style={{ marginBottom: '1rem', opacity: 0.5 }}
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
              <p style={{ fontSize: '1.125rem', marginBottom: '0.5rem' }}>No markdown files loaded</p>
              <p style={{ fontSize: '0.875rem' }}>Upload files, a folder, or drag and drop markdown files here</p>
            </div>
          )}
        </main>
      </div>

      <CommandPalette isOpen={showThemeModal} onClose={() => setShowThemeModal(false)}>
        <div
          style={{
            background: 'var(--card-bg)',
            border: '1px solid var(--card-border)',
            borderRadius: '0.75rem',
            padding: '0.5rem',
            minWidth: '280px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.24)',
          }}
        >
          <div style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid var(--card-border)', marginBottom: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 600 }}>Select Theme</h3>
            <div style={{ position: 'relative' }}>
              <svg 
                width="14" 
                height="14" 
                viewBox="0 0 24 24" 
                fill="none" 
                stroke="currentColor" 
                strokeWidth="2"
                style={{ 
                  position: 'absolute', 
                  left: '0.5rem', 
                  top: '50%', 
                  transform: 'translateY(-50%)',
                  color: 'var(--text-secondary)',
                  pointerEvents: 'none'
                }}
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={themeInputRef}
                type="text"
                placeholder="Filter themes..."
                value={themeSearchQuery}
                onChange={(e) => {
                  setThemeSearchQuery(e.target.value);
                  setThemeIndex(0);
                }}
                style={{
                  width: '100%',
                  padding: '0.375rem 0.375rem 0.375rem 1.75rem',
                  borderRadius: '0.25rem',
                  border: '1px solid var(--card-border)',
                  background: 'var(--background)',
                  color: 'var(--foreground)',
                  fontSize: '0.8125rem',
                  boxSizing: 'border-box'
                }}
              />
            </div>
          </div>
          {filteredThemes.map((t, idx) => (
            <button
              key={t.value}
              onClick={() => {
                setTheme(t.value);
                setShowThemeModal(false);
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                padding: '0.625rem 0.75rem',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                background: idx === themeIndex ? 'var(--primary)' : 'transparent',
                color: idx === themeIndex ? 'var(--background)' : 'var(--foreground)',
                fontSize: '0.875rem',
                textAlign: 'left'
              }}
            >
              <span
                style={{
                  width: '24px',
                  height: '24px',
                  borderRadius: '6px',
                  background: t.color,
                  border: '1px solid var(--card-border)',
                  flexShrink: 0
                }}
              />
              {t.label}
              {idx === themeIndex && (
                <svg style={{ marginLeft: 'auto' }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
        </div>
      </CommandPalette>
    </div>
  );
}
