import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Sparkles,
  Cpu,
  Thermometer,
  Trash2,
  User,
  Bot,
  ArrowRight,
  RefreshCw,
  Plus,
  MessageSquare,
  Home
} from 'lucide-react';

const generateThreadId = () => {
  return 'thread_' + Math.random().toString(36).substring(2, 15) + '_' + Date.now();
};

function App() {
  const [sessions, setSessions] = useState(() => {
    const saved = localStorage.getItem('scholargraph_sessions');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {
        console.error("Failed to parse saved sessions:", e);
      }
    }
    const initialThreadId = generateThreadId();
    return [{ id: initialThreadId, title: 'New Chat', messages: [] }];
  });

  const [activeSessionId, setActiveSessionId] = useState(() => {
    const savedActive = localStorage.getItem('scholargraph_active_session_id');
    if (savedActive) {
      return savedActive;
    }
    return sessions[0]?.id || '';
  });

  const [input, setInput] = useState('');
  const [model, setModel] = useState('llama-3.1-8b-instant');
  const [temperature, setTemperature] = useState(0.0);
  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState('');

  const messagesEndRef = useRef(null);

  // Sync sessions to localStorage
  useEffect(() => {
    localStorage.setItem('scholargraph_sessions', JSON.stringify(sessions));
  }, [sessions]);

  // Sync activeSessionId to localStorage
  useEffect(() => {
    localStorage.setItem('scholargraph_active_session_id', activeSessionId);
  }, [activeSessionId]);

  // Retrieve active session details
  const activeSession = sessions.find(s => s.id === activeSessionId) || sessions[0] || { id: '', title: 'New Chat', messages: [] };
  const messages = activeSession.messages;
  const threadId = activeSession.id;

  // Auto-scroll to the bottom of the chat list
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Dynamic loading messages to show step-by-step progress
  useEffect(() => {
    if (loading) {
      const steps = [
        "Analyzing prompt...",
        "Executing Tavily search...",
        "Querying Wikipedia databases...",
        "Searching Arxiv for scientific papers...",
        "Synthesizing references...",
        "Generating final response..."
      ];
      let stepIndex = 0;
      setLoadingStep(steps[0]);

      const interval = setInterval(() => {
        stepIndex = (stepIndex + 1) % steps.length;
        setLoadingStep(steps[stepIndex]);
      }, 3500);

      return () => clearInterval(interval);
    }
  }, [loading]);

  const updateSessionMessages = (sessionId, updateFn) => {
    setSessions(prev => prev.map(s => {
      if (s.id === sessionId) {
        const newMsgs = typeof updateFn === 'function' ? updateFn(s.messages) : updateFn;
        let title = s.title;
        if (s.title === 'New Chat' && newMsgs.length > 0) {
          const firstUserMsg = newMsgs.find(m => m.role === 'user');
          if (firstUserMsg) {
            const words = firstUserMsg.content.split(' ');
            title = words.slice(0, 5).join(' ') + (words.length > 5 ? '...' : '');
          }
        }
        return { ...s, title, messages: newMsgs };
      }
      return s;
    }));
  };

  const handleSend = async (textToSend) => {
    const prompt = textToSend || input;
    if (!prompt.trim()) return;

    const userMsg = { role: 'user', content: prompt };
    updateSessionMessages(activeSessionId, prev => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const response = await fetch('http://13.207.196.167:8000/api/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input_text: prompt,
          thread_id: threadId,
          model_name: model,
          temperature: parseFloat(temperature),
        }),
      });

      if (!response.ok) {
        throw new Error(`Server returned status ${response.status}`);
      }

      updateSessionMessages(activeSessionId, prev => [...prev, { role: 'assistant', content: '' }]);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;

          try {
            const eventData = JSON.parse(trimmed.slice(6));
            if (eventData.type === 'token') {
              setLoading(false);

              setSessions(prev => prev.map(s => {
                if (s.id === activeSessionId) {
                  const updatedMsgs = [...s.messages];
                  const last = updatedMsgs[updatedMsgs.length - 1];
                  if (last && last.role === 'assistant') {
                    updatedMsgs[updatedMsgs.length - 1] = {
                      ...last,
                      content: last.content + eventData.content
                    };
                  }
                  return { ...s, messages: updatedMsgs };
                }
                return s;
              }));
            } else if (eventData.type === 'tool_start') {
              const toolDescriptions = {
                'arxiv': 'Searching arXiv scientific databases...',
                'wikipedia': 'Querying Wikipedia reference data...',
                'brave_search': 'Searching Tavily web engine...',
                'tavily_search_results_json': 'Searching Tavily web engine...'
              };
              setLoadingStep(toolDescriptions[eventData.tool] || `Executing tool ${eventData.tool}...`);
            } else if (eventData.type === 'error') {
              setSessions(prev => prev.map(s => {
                if (s.id === activeSessionId) {
                  const updatedMsgs = [...s.messages];
                  const last = updatedMsgs[updatedMsgs.length - 1];
                  if (last && last.role === 'assistant') {
                    updatedMsgs[updatedMsgs.length - 1] = {
                      ...last,
                      content: last.content + `\n\n⚠️ **API Error:** ${eventData.content}`
                    };
                  } else {
                    updatedMsgs.push({
                      role: 'assistant',
                      content: `⚠️ **API Error:** ${eventData.content}`
                    });
                  }
                  return { ...s, messages: updatedMsgs };
                }
                return s;
              }));
              setLoading(false);
              return;
            }
          } catch (err) {
            console.error("SSE parse error:", err);
          }
        }
      }
    } catch (error) {
      console.error("API Error:", error);
      setSessions(prev => prev.map(s => {
        if (s.id === activeSessionId) {
          const updatedMsgs = [...s.messages];
          const last = updatedMsgs[updatedMsgs.length - 1];
          if (last && last.role === 'assistant' && last.content === '') {
            updatedMsgs[updatedMsgs.length - 1] = {
              ...last,
              content: `⚠️ **Failed to connect to backend.** Please ensure the FastAPI backend is running.\n\n*Error details: ${error.message}*`
            };
          } else {
            updatedMsgs.push({
              role: 'assistant',
              content: `⚠️ **Failed to connect to backend.** Please ensure the FastAPI backend is running.\n\n*Error details: ${error.message}*`
            });
          }
          return { ...s, messages: updatedMsgs };
        }
        return s;
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleNewChat = () => {
    const newId = generateThreadId();
    setSessions(prev => [{ id: newId, title: 'New Chat', messages: [] }, ...prev]);
    setActiveSessionId(newId);
  };

  const handleDeleteSession = (sessionId, e) => {
    e.stopPropagation();
    const remainingSessions = sessions.filter(s => s.id !== sessionId);
    if (remainingSessions.length === 0) {
      const newId = generateThreadId();
      setSessions([{ id: newId, title: 'New Chat', messages: [] }]);
      setActiveSessionId(newId);
    } else {
      setSessions(remainingSessions);
      if (activeSessionId === sessionId) {
        setActiveSessionId(remainingSessions[0].id);
      }
    }
  };

  const clearChat = () => {
    setSessions(prev => prev.map(s => {
      if (s.id === activeSessionId) {
        return { ...s, title: 'New Chat', messages: [] };
      }
      return s;
    }));
  };

  // Helper function to format markdown to basic HTML
  const formatMessage = (text) => {
    if (!text) return "";

    // Escape HTML tag characters to prevent XSS
    let escaped = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Code blocks (```code```)
    escaped = escaped.replace(/```([\s\S]*?)```/g, (match, p1) => {
      return `<pre><code>${p1.trim()}</code></pre>`;
    });

    // Inline code (`code`)
    escaped = escaped.replace(/`([^`]+)`/g, "<code>$1</code>");

    // Bold text (**bold**)
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

    // Markdown Links [text](url)
    escaped = escaped.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    // Bullet points (* point)
    escaped = escaped.replace(/^\*\s+(.+)$/gm, "<li>$1</li>");

    // Group adjacent li items into a single list
    const paragraphs = escaped.split('\n\n');
    return paragraphs.map(p => {
      if (p.includes('<li>')) {
        return `<ul>${p}</ul>`;
      }
      return `<p>${p.replace(/\n/g, '<br/>')}</p>`;
    }).join('');
  };

  const suggestedPrompts = [
    {
      title: "Plant Disease Detection",
      desc: "Finds a recent research paper on plant disease detection.",
      prompt: "Find recent research paper on plant disease detection."
    },
    {
      title: "Summarize topic",
      desc: "Retrieves context from Wikipedia.",
      prompt: "Summarize the key historical milestones in Machine Learning."
    },
    {
      title: "Get current news",
      desc: "Executes live web search.",
      prompt: "Search for the latest news on AI agents and multi-agent frameworks."
    },
    {
      title: "Compare concepts",
      desc: "Combines logic and reference tools.",
      prompt: "Explain the difference between supervised and unsupervised learning with real world examples."
    }
  ];

  return (
    <div className="app-container">
      {/* Sidebar Panel */}
      <aside className="sidebar">
        <div className="logo-container" onClick={handleNewChat} style={{ cursor: 'pointer' }} title="Go Home / Start New Chat">
          <Sparkles className="logo-icon" size={24} />
          <h1 className="logo-text">ScholarGraph AI</h1>
        </div>

        {/* Sidebar Actions */}
        <div className="sidebar-actions">
          <button
            onClick={handleNewChat}
            className="btn-home"
            title="Go Home"
          >
            <Home size={18} />
          </button>
          <button
            onClick={handleNewChat}
            className="btn-primary btn-new-chat"
            title="Start New Chat"
          >
            <Plus size={16} />
            New Chat
          </button>
        </div>

        {/* Chat History Section */}
        <div className="history-section">
          <h3 className="history-title">Recent Chats</h3>
          <div className="history-list">
            {sessions.map((session) => (
              <div
                key={session.id}
                className={`history-item ${session.id === activeSessionId ? 'active' : ''}`}
                onClick={() => setActiveSessionId(session.id)}
              >
                <div className="history-item-content">
                  <MessageSquare size={16} className="history-item-icon" />
                  <span className="history-item-title">{session.title}</span>
                </div>
                <button
                  onClick={(e) => handleDeleteSession(session.id, e)}
                  className="btn-delete-session"
                  title="Delete Chat"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="config-section">
          {/* Model Selector */}
          <div className="config-item">
            <label className="config-label">
              <Cpu size={14} />
              Model
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="config-select"
              disabled={loading}
            >
              <option value="llama-3.1-8b-instant">Llama 3.1 8B (Fast)</option>
              <option value="llama-3.3-70b-versatile">Llama 3.3 70B (Smart)</option>
              <option value="mixtral-8x7b-32768">Mixtral 8x7B</option>
              <option value="gemma2-9b-it">Gemma 2 9B</option>
            </select>
          </div>

          {/* Temperature Slider */}
          <div className="config-item">
            <label className="config-label">
              <Thermometer size={14} />
              Temperature: {parseFloat(temperature).toFixed(1)}
            </label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
              className="config-slider"
              disabled={loading}
            />
          </div>

          {/* Clear History */}
          <button
            onClick={clearChat}
            className="btn-secondary"
            title="Clear Chat history"
            disabled={messages.length === 0}
          >
            <Trash2 size={16} />
            Clear Chat History
          </button>
        </div>

      </aside>

      {/* Main Chat Feed */}
      <main className="chat-area">
        {/* Header */}
        <header className="chat-header">
          <div className="chat-title-info">
            <h2 className="chat-title-text">ScholarGraph AI Assistant</h2>
            <div className="chat-status">
              <span className="status-dot"></span>
              <span>Backend Connected</span>
            </div>
          </div>
        </header>

        {/* Conversation List */}
        <div className="messages-container">
          {messages.length === 0 ? (
            <div className="welcome-container">
              <div className="welcome-logo-glow">
                <Sparkles size={36} />
              </div>
              <h3 className="welcome-title">Welcome to ScholarGraph AI</h3>
              <p className="welcome-subtitle">
                A multi-tool research assistant powered by LangGraph. Ask complex questions to search Arxiv, Wikipedia, and the web.
              </p>

              <div className="suggested-grid">
                {suggestedPrompts.map((item, index) => (
                  <button
                    key={index}
                    onClick={() => handleSend(item.prompt)}
                    className="suggested-card"
                  >
                    <div className="suggested-title">{item.title}</div>
                    <div className="suggested-desc">{item.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg, index) => (
                <div key={index} className={`message-wrapper ${msg.role}`}>
                  <div className={`avatar ${msg.role}`}>
                    {msg.role === 'user' ? <User size={16} /> : <Bot size={16} />}
                  </div>
                  <div
                    className="message-bubble"
                    dangerouslySetInnerHTML={{ __html: formatMessage(msg.content) }}
                  />
                </div>
              ))}

              {/* Spinner loader indicator */}
              {loading && (
                <div className="message-wrapper assistant">
                  <div className="avatar bot">
                    <Bot size={16} />
                  </div>
                  <div className="message-bubble">
                    <div className="loading-wrapper">
                      <div className="loading-dots">
                        <span></span>
                        <span></span>
                        <span></span>
                      </div>
                      <span className="loading-text">{loadingStep}</span>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Controls */}
        <footer className="input-container">
          <form
            onSubmit={(e) => { e.preventDefault(); handleSend(); }}
            className="input-form"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything (research, papers, live search)..."
              className="chat-input"
              disabled={loading}
            />
            <button
              type="submit"
              className="send-btn"
              disabled={loading || !input.trim()}
            >
              <Send size={18} />
            </button>
          </form>
        </footer>
      </main>
    </div>
  );
}

export default App;
