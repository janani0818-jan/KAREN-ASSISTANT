# ⚡ K.A.R.E.N. — Intelligent Personal AI Assistant

### Knowledge Assistant & Responsive Executive Network

\<p align="center">
&#x20; \<strong>Inspired by Tony Stark's K.A.R.E.N. | Engineered by JANEX ROBOTICS\</strong>
\</p>

\<p align="center">
&#x20; An intelligent, voice-first personal AI system combining conversational intelligence, contextual memory, visual perception, proactive assistance, and controlled digital interaction.
\</p>

\<p align="center">
&#x20; \<img src="[https://img.shields.io/badge/K.A.R.E.N.-AI%20SYSTEM-C5A46D?style=for-the-badge](https://img.shields.io/badge/K.A.R.E.N.-AI%20SYSTEM-C5A46D?style=for-the-badge)" />
&#x20; \<img src="[https://img.shields.io/badge/JANEX-ROBOTICS-171B23?style=for-the-badge](https://img.shields.io/badge/JANEX-ROBOTICS-171B23?style=for-the-badge)" />
&#x20; \<img src="[https://img.shields.io/badge/STATUS-IN%20DEVELOPMENT-orange?style=for-the-badge](https://img.shields.io/badge/STATUS-IN%20DEVELOPMENT-orange?style=for-the-badge)" />
&#x20; \<img src="[https://img.shields.io/badge/TYPE-PERSONAL%20AI-blueviolet?style=for-the-badge](https://img.shields.io/badge/TYPE-PERSONAL%20AI-blueviolet?style=for-the-badge)" />
\</p>

\<p align="center">
&#x20; \<img src="[https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black](https://img.shields.io/badge/React-19-61DAFB?logo=react\&logoColor=black)" />
&#x20; \<img src="[https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript\&logoColor=white)" />
&#x20; \<img src="[https://img.shields.io/badge/Node.js-Backend-339933?logo=nodedotjs&logoColor=white](https://img.shields.io/badge/Node.js-Backend-339933?logo=nodedotjs\&logoColor=white)" />
&#x20; \<img src="[https://img.shields.io/badge/Google-Gemini-4285F4?logo=google&logoColor=white](https://img.shields.io/badge/Google-Gemini-4285F4?logo=google\&logoColor=white)" />
&#x20; \<img src="[https://img.shields.io/badge/SQLite-Database-003B57?logo=sqlite&logoColor=white](https://img.shields.io/badge/SQLite-Database-003B57?logo=sqlite\&logoColor=white)" />
\</p>

---

## 🧠 01. Introduction

K.A.R.E.N. (Knowledge Assistant & Responsive Executive Network) is an intelligent personal AI assistant developed under JANEX ROBOTICS.

Inspired by Tony Stark's fictional AI assistant created for Peter Parker, K.A.R.E.N. explores a more integrated approach to personal artificial intelligence.

Unlike conventional chatbot applications that primarily respond to individual prompts, K.A.R.E.N. is designed to maintain conversational continuity, retrieve relevant user-approved memories, interpret visual information, organize daily activities, and coordinate controlled actions.

The system combines cloud-based AI intelligence with persistent local storage, voice interaction, and a mobile-compatible interface.

**Core philosophy:**

> Not just an AI that answers questions. An intelligent system that understands context, anticipates needs, and helps execute tasks.

---

## 🎯 02. Project Objectives

- Develop a context-aware conversational AI.
- Implement natural voice-based interaction.
- Establish persistent and structured memory.
- Integrate visual intelligence through camera-based perception.
- Develop proactive assistance and intelligent task management.
- Enable controlled interactions with digital environments.
- Support multilingual conversations.
- Build a modular architecture for future AI capabilities.
- Maintain security, privacy, and user authorization.

---

## ⚙️ 03. System Architecture

K.A.R.E.N. follows a modular client-server architecture.

```text
                   ┌─────────────────────────┐
                   │         USER            │
                   │   Voice / Text / Image  │
                   └────────────┬────────────┘
                                │
                   ┌────────────▼────────────┐
                   │      REACT CLIENT       │
                   │     TypeScript UI       │
                   │   Dashboard / HUD       │
                   └────────────┬────────────┘
                                │
                   ┌────────────▼────────────┐
                   │      EXPRESS SERVER     │
                   │      API GATEWAY        │
                   └────────────┬────────────┘
                                │
                   ┌────────────▼────────────┐
                   │     K.A.R.E.N. CORE     │
                   │     AI ORCHESTRATOR     │
                   │   Context Intelligence  │
                   └────────────┬────────────┘
                                │
             ┌──────────────────┼──────────────────┐
             │                  │                  │
      ┌──────▼──────┐    ┌──────▼──────┐    ┌──────▼──────┐
      │ MEMORY      │    │ VISUAL      │    │ VOICE       │
      │ ENGINE      │    │ INTELLIGENCE│    │ ENGINE      │
      └──────┬──────┘    └──────┬──────┘    └──────┬──────┘
             │                  │                  │
      ┌──────▼──────┐    ┌──────▼──────┐    ┌──────▼──────┐
      │ SQLite      │    │ Camera /    │    │ Speech /    │
      │ Firebase    │    │ Vision AI   │    │ Gemini TTS  │
      └─────────────┘    └─────────────┘    └─────────────┘
                                │
                   ┌────────────▼────────────┐
                   │    INTELLIGENCE LAYER   │
                   │  Proactive Assistance  │
                   │  Task Management       │
                   │  Approved Actions      │
                   └────────────┬────────────┘
                                │
                   ┌────────────▼────────────┐
                   │     RESPONSE ENGINE     │
                   │    Text / Neural Voice  │
                   └─────────────────────────┘
```

### Architectural components

| Component         | Responsibility                                   |
| ----------------- | ------------------------------------------------ |
| React Client      | User interface and interaction                   |
| Express Backend   | API management and server operations             |
| AI Orchestrator   | Conversation coordination and context management |
| AI Engine         | Gemini-powered reasoning and generation          |
| Memory Engine     | Persistent memory and retrieval                  |
| Vision Controller | Camera processing and visual analysis            |
| Voice Engine      | Speech recognition and voice generation          |
| Proactive Engine  | Contextual suggestions and assistance            |
| Database Layer    | Structured local persistence                     |
| Cloud Sync        | Optional Firebase synchronization                |

---

## 🚀 04. Implemented Capabilities

### 4.1 Conversational Intelligence

- Context-aware conversations.
- Streaming AI responses.
- Conversation history.
- Follow-up reference handling.
- Context isolation and reset.
- Multilingual conversation support.

### 4.2 Voice Intelligence

- Voice-based interaction.
- Speech recognition.
- Gemini-powered audio transcription.
- Neural text-to-speech.
- Streaming audio responses.
- Push-to-talk interaction.
- Foreground wake-phrase functionality.
- Speech interruption controls.

### 4.3 Persistent Memory

- Structured memory storage.
- User-approved memory creation.
- Context-aware memory retrieval.
- Memory categorization.
- Retention and expiration policies.
- Memory editing and deletion.
- Optional Firebase synchronization.
- Optional AES-256-GCM encryption at rest.

### 4.4 Visual Intelligence

- Camera-based visual analysis.
- Browser webcam integration.
- IP webcam integration.
- Image-based analysis.
- Visual context management.
- Privacy shutdown controls.

### 4.5 Mobile Vision HUD

- Mobile-first HUD interface.
- Live camera interaction.
- Real-time status indicators.
- WebSocket-based communication.
- Camera and microphone privacy controls.
- Progressive Web App installation support.

### 4.6 Intelligent Organization

- Task management.
- Priority management.
- Reminder scheduling.
- Notes management.
- Daily agenda.
- Contextual proactive suggestions.

### 4.7 Controlled Action System

- Approved action management.
- Action proposals.
- User confirmation before authorized actions.
- Permission-based execution.
- Action safety controls.

---

## 🛠️ 05. Technology Stack

| Layer                   | Technology              |
| ----------------------- | ----------------------- |
| Frontend                | React 19                |
| Language                | TypeScript              |
| Build Tool              | Vite 8                  |
| Styling                 | Tailwind CSS 4          |
| Backend                 | Node.js + Express       |
| AI Integration          | Google Gemini API       |
| AI SDK                  | Google Gen AI SDK       |
| Database                | SQLite (`node:sqlite`)  |
| Cloud Authentication    | Firebase Authentication |
| Cloud Storage           | Firebase Firestore      |
| Real-time Communication | WebSocket               |
| Mobile Support          | Progressive Web App     |
| Testing                 | Node.js Test Runner     |
| Build                   | Vite + esbuild          |

---

## 🧩 06. Memory & Intelligence Architecture

K.A.R.E.N. uses a hybrid memory architecture.

**Local Memory**

- SQLite-based persistent storage.
- Structured conversation records.
- User-approved memories.
- Tasks, reminders and notes.

**Cloud Memory**

- Optional Firebase Authentication.
- Firestore synchronization.
- Memory versioning.
- Conflict resolution.
- Deletion propagation.

**Memory Security**

- Optional AES-256-GCM encryption at rest.
- Separate server-side encryption key.
- Sensitive-data validation.
- Retention and expiration management.

Note: Encryption is optional and must be configured using `KAREN_MEMORY_KEY`. It is server-side encryption, not end-to-end encryption.

---

## 🔐 07. Security & Privacy

Security is a core architectural requirement.

K.A.R.E.N. incorporates:

- Server-side API credential handling.
- Environment-based secret management.
- Permission-controlled actions.
- Explicit action confirmation.
- Sensitive-data blocking in memory writes.
- Configurable memory encryption.
- Camera and microphone privacy controls.
- Privacy shutdown override.
- Controlled visual-context processing.
- API usage and spending limits.

The system does not claim unrestricted autonomous computer access.

---

## 📱 08. Mobile Architecture

K.A.R.E.N. is developed as a responsive Progressive Web Application.

Mobile capabilities include:

- Standalone installation.
- Responsive navigation.
- Mobile Vision HUD.
- Camera integration.
- Voice interaction.
- Memory access.
- Offline application shell.
- Safe-area optimized layouts.

**Important limitation:** K.A.R.E.N. is not currently a native Android application. Background, screen-off wake-word detection is not supported by the current PWA architecture. Physical Android device testing remains pending.

---

## 🏗️ 09. Development Progress

| Development Phase                   | Status            |
| ----------------------------------- | ----------------- |
| Initial application architecture    | Complete          |
| Conversational AI integration       | Implemented       |
| Voice subsystem                     | Implemented       |
| Visual intelligence subsystem       | Implemented       |
| Mobile Vision HUD                   | Implemented       |
| Hybrid memory architecture          | Implemented       |
| Cloud AI orchestration              | Implemented       |
| Proactive intelligence              | Implemented       |
| Mobile PWA optimization             | Software verified |
| Phase 3.2D integration and QA       | Complete          |
| Phase 3.2E                          | Not started       |
| Physical Android acceptance testing | Pending           |

### Quality Assurance

Latest Phase 3.2D QA report:

- Automated tests: **96/96 passed**
- TypeScript static analysis: Passed
- Application build verification: Passed
- Browser verification: Passed
- Live API verification: Passed

Remaining verification:

- Physical Android device testing.
- Live Firebase synchronization testing.
- Production encryption configuration.

---

## 💻 10. Run Locally

### Prerequisites

- Node.js with `node:sqlite` support.
- npm.
- Google Gemini API key.

### Installation

Clone the repository:

```bash
git clone https://github.com/janani0818-jan/KAREN-ASSISTANT.git

cd KAREN-ASSISTANT
```

Install dependencies:

```bash
npm install
```

Configure environment variables:

```bash
cp .env.example .env
```

Add your Gemini API key to `.env`:

```env
GEMINI_API_KEY=your_gemini_api_key

KAREN_MEMORY_KEY=
```

Keep API credentials on the server. Never commit `.env` or expose secrets in frontend code.

Start the development server:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

### Available Commands

| Command           | Purpose                    |
| ----------------- | -------------------------- |
| `npm run dev`     | Start development server   |
| `npm run build`   | Build frontend and backend |
| `npm run start`   | Start production server    |
| `npm run lint`    | TypeScript validation      |
| `npm run preview` | Preview frontend build     |

---

## 🧪 11. Testing

Run the automated test suite:

```bash
npx tsx --test src/lib/*.test.ts server/integration/*.test.ts server/*.test.ts
```

The latest recorded QA result is 96 successful tests.

For additional verification, consult the milestone and quality-assurance reports in this repository.

---

## 🗺️ 12. Future Development

The long-term development direction includes:

- Advanced multi-agent coordination.
- Improved contextual reasoning.
- Expanded multilingual support.
- More sophisticated visual understanding.
- Secure desktop integration.
- Advanced proactive task planning.
- Improved offline capabilities.
- Native mobile integration.
- Expanded system observability.
- Performance and reliability optimization.

These are future objectives, not currently completed capabilities.

---

## 🌌 13. Vision

The ambition behind K.A.R.E.N. is to explore the development of a more integrated personal AI system.

An assistant capable of understanding conversations, retaining relevant information, interpreting visual environments, organizing activities, and coordinating useful digital operations.

The goal is not simply to reproduce a fictional AI assistant, but to engineer practical intelligent systems inspired by that vision.

**K.A.R.E.N. — Intelligence Beyond Conversation.**

---

## 🏢 14. Developed By

\<p align="center">   \<strong>JANEX ROBOTICS\</strong>   \<br/>   \<em>Engineering Intelligent Systems.\</em> \</p>

An independent technology initiative focused on artificial intelligence, intelligent automation, software engineering, and next-generation computing.

\<p align="center">   \<strong>Designed with ambition. Engineered with intelligence.\</strong>   \<br/>   \<sub>© 2026 JANEX ROBOTICS. All rights reserved.\</sub> \</p>

\<p align="center">
&#x20; K.A.R.E.N. is an independent project inspired by fictional technology.
&#x20; It is not affiliated with or endorsed by Marvel or its parent companies.
\</p>
