<div align="center">
<img src="docs/assets/agos-banner.webp" width="500" alt="AGOS banner">
 
<h1 align="center">🌊 A.G.O.S. — Abiso at Gabay sa Oras ng Sakuna</h1>
<i>"Sa bawat AGOS, may gabay."</i>
<br/><br/>
<b>AGOS (Abiso at Gabay sa Oras ng Sakuna)</b> is a disaster-information web application designed to help communities stay informed and prepared during emergencies, with an initial focus on Batangas City. It provides residents with access to localized flood and weather information, community hazard reports, evacuation center and route information, emergency resources, and public advisories. Through its interactive maps, reporting features, and disaster-preparedness chatbot, AGOS aims to improve public awareness, support informed decision-making, and help residents navigate disaster situations safely.
</div>
 
## 💭 Overview

Tuwing may bagyo o malakas na ulan, ang pinakamahalaga ay **maagang abiso** at **malinaw na gabay**.

**AGOS** brings disaster-related information and community reporting together in one platform. It helps residents stay informed about local flood conditions, view affected areas and available routes, access evacuation center information and emergency hotlines, and submit community reports. 

## 👥 Who Is AGOS For?

- 🏘️ **Residents of Batangas City** – Access local hazard information and public advisories, submit community flood reports, check available routes and evacuation centers, and find emergency hotline numbers.
- 🧑‍💼 **Administrators** – Review and manage community reports, maintain hazard and route information, manage emergency hotline records, and publish alerts and announcements.

## ✨ Features

- 🚨 **In-App Alerts and Announcements** – View published disaster alerts, safety advisories, and public announcements.
- 🌧️ **Flood Information and Reporting** – View local flood-related information and submit community reports about flooding and other hazardous conditions. Administrators can review reports and manage hazard information.
- 🗺️ **Transportation and Route Information** – Explore available routes and view reported hazards that may affect travel.
- 🏫 **Evacuation Center Information** – Access information about listed evacuation centers in the covered area.
- 🤖 **Disaster-Preparedness Chatbot** – Get general information and guidance about disaster preparedness and safety.
- 📞 **Emergency Hotlines** – Find listed emergency contact numbers for assistance during emergencies.
- 🔐 **User Account Management** – Register, sign in, and manage personal profile information.
- 📍 **Localized Coverage** – Provides disaster-related information and services focused on Batangas City, with coverage depending on available local data.

## 👤 User Roles

| Role | Description |
|---|---|
| **Resident (User)** | Register and manage an account, view local hazard information and advisories, submit flood reports, explore routes and evacuation centers, use the chatbot, and access emergency hotlines. |
| **Administrator** | Review community reports, manage hazard locations and route information, maintain emergency hotline records, and publish alerts and announcements. |
 
## 🗄️ Database Schema

AGOS uses a relational database powered by **Supabase PostgreSQL** to manage user information, disaster alerts, public announcements, community reports, flood monitoring, and transportation data.

### Main Tables

| Table | Description |
|---|---|
| `profiles` | Stores user profiles, contact information, geographical assignment, account roles, notification preferences, and privacy consent records. |
| `provinces` | Stores province reference data using PSGC codes. |
| `cities_municipalities` | Stores cities and municipalities linked to their respective provinces. |
| `barangays` | Stores barangays linked to their respective cities or municipalities. |
| `alerts` | Stores disaster alerts, including severity, descriptions, validity periods, sources, and publication status. |
| `alert_targets` | Defines the geographical areas targeted by disaster alerts. |
| `announcements` | Stores public announcements, advisories, weather updates, and monitoring information. |
| `announcement_targets` | Defines the geographical areas targeted by announcements. |
| `reports` | Stores community-submitted incident reports, including report type, location, coordinates, descriptions, and verification status. |
| `report_media` | Stores references to uploaded media attached to community reports. |
| `report_reviews` | Records administrative reviews, status changes, assessed severity, and review reasons. |
| `flood_conditions` | Stores flood condition assessments, including severity, confidence levels, report counts, and observation timestamps. |
| `flood_reports` | Stores flood observations, including coordinates, water levels, radius, depth, source, and expiration details. |
| `transport_routes` | Stores transportation route information, including route codes, names, types, status, waypoints, and geographic geometry. |
| `hotlines` | Stores emergency hotline contact information, including names, numbers, categories, and activation status. |
| `contact_messages` | Stores messages submitted through the contact form, including sender information and message status. |
| `audit_events` | Records administrative and system activities, including the actor, action, affected entity, and additional details. |

### Database Relationships

The database uses primary keys and foreign key constraints to maintain relationships and data integrity.

- **User Management:** `profiles` references Supabase Authentication users through `auth.users`.
- **Geographical Data:** `provinces`, `cities_municipalities`, and `barangays` establish the geographical hierarchy used throughout the system.
- **Alerts and Announcements:** `alerts` and `announcements` are connected to their respective target tables for location-based information distribution.
- **Community Reporting:** `reports` is connected to user profiles, report media, and report reviews.
- **Flood Monitoring:** `flood_conditions` stores flood assessments, while `flood_reports` stores individual flood observations.
- **Transportation:** `transport_routes` stores transportation route information and geographic data.
- **System Monitoring:** `audit_events` records activities associated with user profiles.

### Database Technologies

- **Database:** PostgreSQL
- **Backend Platform:** Supabase
- **Authentication:** Supabase Auth
- **File Storage:** Supabase Storage
- **Data Integrity:** Primary keys, foreign keys, unique constraints, and check constraints
 
## 🛠️ Tech Stack

- **Frontend:** React 19, Vite, and Tailwind CSS
- **Backend:** Node.js HTTP server
- **Database:** Supabase (PostgreSQL, Authentication, and Realtime)
- **Alerts:** Supabase-backed in-app alerts and announcements (SMS/email delivery is not currently configured)
- **Maps and Routing:** Leaflet with OpenStreetMap; OSRM for route calculations
- **Chatbot:** Node.js chatbot API with Groq, Google Gemini, and OpenRouter providers


## 🧱 Project Structure

```bash
_G9-WebSystem/
├── .github/                    # GitHub Actions CI and Dependabot config
├── .gitignore
├── README.md
├── client/                     # React + Vite web application
│   ├── .env.example
│   ├── index.html
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx              # Application routes
│       ├── main.jsx             # Client entry point
│       ├── assets/              # Logos, icons, and illustrations
│       ├── components/          # Shared UI and admin components
│       ├── config/              # API and map configuration
│       ├── contexts/            # React context providers
│       ├── data/                # Static application data
│       ├── hooks/               # Reusable React hooks
│       ├── layouts/             # Main and authentication layouts
│       ├── lib/                 # Shared utilities and Supabase client
│       ├── pages/               # User-facing pages
│       │   └── admin/           # Admin dashboard pages
│       ├── routes/              # Route guards
│       └── services/            # API, Supabase, and feature services
├── docs/                       # Documentation, assets, and security checks
│   ├── assets/
│   │   └── agos-banner.webp
│   └── security/
│       ├── security-test-log.md
│       └── smoke-checks.mjs
└── server/                     # Node.js API server
    ├── .env.example             # Server environment variables
    ├── index.js                 # Server entry point
    ├── chat.js                  # Chat request handling
    ├── providers.js             # LLM provider integrations
    ├── systemPrompt.js          # Chatbot system prompt
    ├── localReply.js            # Local fallback replies
    ├── config.js                # Server configuration
    ├── floodReportsStore.js     # Flood report data access
    ├── floodRaster/             # Flood susceptibility and rainfall raster jobs
    ├── data/
    │   └── flood-reports.json
    ├── sql/                     # Database SQL policies and schemas
    └── chat.test.js
```
 
## 🖥️ How to Run the Project

### Prerequisites

Make sure the following are installed or available:

- [Node.js](https://nodejs.org/) and npm
- A [Supabase](https://supabase.com/) project
- An API key from at least one supported chatbot provider:
  - [Groq](https://groq.com/)
  - [Google Gemini](https://ai.google.dev/)
  - [OpenRouter](https://openrouter.ai/)

### Setup

1. Clone the repository:

   ```bash
   git clone https://github.com/elaizaespartinez/AGOS_G9-WebSystem.git
   ```

2. Navigate to the project directory:

   ```bash
   cd AGOS_G9-WebSystem
   ```

3. Install the backend dependencies:

   ```bash
   cd server
   npm install
   cd ..
   ```

4. Install the frontend dependencies:

   ```bash
   cd client
   npm install
   cd ..
   ```

5. Create the environment files by copying the provided examples:

   ```bash
   cp server/.env.example server/.env
   cp client/.env.example client/.env
   ```

   On Windows PowerShell, use:

   ```powershell
   Copy-Item server/.env.example server/.env
   Copy-Item client/.env.example client/.env
   ```

6. Configure the environment variables:

   - In `server/.env`, add your Supabase credentials and at least one chatbot provider API key.
   - In `client/.env`, add your Supabase credentials and configure the backend URL:

   ```env
   VITE_API_URL=http://localhost:3001
   ```

   Refer to the example environment files for the required variable names.

### Run the Application

Open two terminals in the project root directory.

**Terminal 1 — Backend**

```bash
cd server
npm run dev
```

**Terminal 2 — Frontend**

```bash
cd client
npm run dev
```

Open the local URL displayed by Vite in your browser.

Keep both terminals running while using the application.

---

## ✨ Authors & Credits

### Authors

- Espartinez, Elaiza V — Project Manager
- Dagle, Jhude Dominic C. — Frontend Developer
- Guial, Ron Emmanuel M. — Backend Developer

### Credits

- [Supabase](https://supabase.com/) — PostgreSQL database, authentication, and backend services
- [OpenStreetMap](https://www.openstreetmap.org/copyright) — Map data
- [OSRM](https://project-osrm.org/) — Route calculations
- [Groq](https://groq.com/) — Chatbot AI provider
- [Google Gemini](https://ai.google.dev/) — Chatbot AI provider
- [OpenRouter](https://openrouter.ai/) — Chatbot AI provider
 

## ✍️ Other Sections
 
### 🚀 Future Enhancements

- Implement SMS and email notifications for urgent disaster alerts.
- Integrate verified, real-time weather, river-level, and flood-monitoring data from official sources.
- Expand hazard maps, evacuation center locations, and transportation route information to additional cities and provinces.
- Improve route recommendations by considering reported flooding, road closures, and active evacuation orders.
- Enhance the chatbot by integrating up-to-date information from trusted government agencies and disaster-response organizations.
- Develop a Progressive Web App (PWA) experience with optional push notifications.
- Expand administrative reporting, data visualization, and analytics tools to support disaster-response planning and decision-making.

### 📚 References

- [React Documentation](https://react.dev/learn)
- [Vite Guide](https://vite.dev/guide/)
- [Supabase Documentation](https://supabase.com/docs)
- [Leaflet Documentation](https://leafletjs.com/reference.html)
- [OpenStreetMap Copyright and Attribution](https://www.openstreetmap.org/copyright)
- [OSRM Documentation](https://project-osrm.org/docs/)
- [Node.js Documentation](https://nodejs.org/docs/)
- [Google Gemini API Documentation](https://ai.google.dev/gemini-api/docs)
- [Groq API Documentation](https://console.groq.com/docs)
- [OpenRouter Documentation](https://openrouter.ai/docs)


<div align="center">

## 💖 Thank You for Reading!

Thank you for checking out **AGOS — Abiso at Gabay sa Oras ng Sakuna**.

<b>Sa bawat AGOS, may gabay.</b> 🌊

© 2026 **AGOS — Abiso at Gabay sa Oras ng Sakuna**. All rights reserved.

</div>
 
