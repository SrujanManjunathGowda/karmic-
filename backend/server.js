/*
Karmic Canteen - Backend (server.js)
Single-file example using Node.js, Express and MongoDB (Mongoose).

What this provides:
- REST API endpoints for signup/login (JWT auth)
- Admin-protected endpoints to edit weekly menu
- Employee endpoints to record meal responses, submit feedback
- Campaigns endpoints (list/create)
- Static file serving for uploaded campaign images

Files included below in one document for convenience:
  - server.js (this file)
  - package.json (see bottom)
  - .env.example (see bottom)

Run instructions:
1. Install Node.js (v16+ recommended).
2. Create a folder, save this file as server.js.
3. Create a .env file based on .env.example.
4. Run: npm install
5. Start: npm run dev (or node server.js)

NOTE: This is a simple example for development/learning. For production, add
- HTTPS, secure cookie handling, CSRF protections (if using cookies), rate-limiting
- Proper logging, monitoring, sanitization, validation (e.g. celebrate/Joi), tests
- Use cloud storage (S3) for images, environment secrets management

*/

// ------------------------- server.js -------------------------

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(cors());

// Serve uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const PORT = process.env.PORT || 4000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/karmic';
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret_in_prod';

// ------------------------- Mongoose models -------------------------

mongoose.connect(MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log('MongoDB connected'))
  .catch(err => console.error('MongoDB error', err));

const UserSchema = new mongoose.Schema({
  empId: String,
  name: String,
  email: { type: String, unique: true },
  password: String, // hashed
  role: { type: String, enum: ['admin', 'employee'], default: 'employee' }
}, { timestamps: true });
const User = mongoose.model('User', UserSchema);

const WeeklyMenuSchema = new mongoose.Schema({
  day: { type: String, unique: true },
  Breakfast: String,
  Lunch: String,
  snacks: String,
  Dinner: String
});
const WeeklyMenu = mongoose.model('WeeklyMenu', WeeklyMenuSchema);

const MealResponseSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  dateString: String, // e.g. '2025-11-04' (ISO date)
  meal: String, // Breakfast, Lunch, snacks, Dinner
  response: { type: String, enum: ['yes', 'no'] }
}, { timestamps: true });
const MealResponse = mongoose.model('MealResponse', MealResponseSchema);

const FeedbackSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  text: String,
  time: { type: Date, default: Date.now }
});
const Feedback = mongoose.model('Feedback', FeedbackSchema);

const CampaignSchema = new mongoose.Schema({
  name: String,
  imgPath: String, // /uploads/filename
  description: String,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });
const Campaign = mongoose.model('Campaign', CampaignSchema);

// ------------------------- Helpers / Middleware -------------------------

async function createDefaultAdminAndMenu() {
  const admin = await User.findOne({ email: 'admin@karmic.com' });
  if (!admin) {
    const hashed = await bcrypt.hash('admin123', 10);
    await User.create({ email: 'admin@karmic.com', password: hashed, role: 'admin', name: 'Admin' });
    console.log('Default admin created: admin@karmic.com / admin123');
  }

  const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const existing = await WeeklyMenu.countDocuments();
  if (existing === 0) {
    const defaultMenu = {
      Monday:{Breakfast:'Dosa',Lunch:'Rice & Sambar',snacks:'Samosa',Dinner:'Chapathi'},
      Tuesday:{Breakfast:'Idli',Lunch:'Veg Pulav',snacks:'Aloo Baji',Dinner:'Roti & Dal'},
      Wednesday:{Breakfast:'Upma',Lunch:'Curd Rice',snacks:'Pav Bhaji',Dinner:'Fried Rice'},
      Thursday:{Breakfast:'Pongal',Lunch:'Bisi Bele Bath',snacks:'Gobi',Dinner:'Chapathi'},
      Friday:{Breakfast:'Poori',Lunch:'Biryani',snacks:'Pani Puri',Dinner:'Fried Noodles'},
      Saturday:{Breakfast:'Dosa',Lunch:'Veg Meals',snacks:'Veg Puff',Dinner:'Paratha'},
      Sunday:{Breakfast:'Pancake',Lunch:'Veg Pulao',snacks:'French Fries',Dinner:'Pasta'}
    };
    for (const d of days) {
      const item = defaultMenu[d] || {Breakfast:'',Lunch:'',snacks:'',Dinner:''};
      await WeeklyMenu.create(Object.assign({ day: d }, item));
    }
    console.log('Default weekly menu initialized');
  }
}
createDefaultAdminAndMenu().catch(console.error);

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).json({ message: 'Missing authorization header' });
  const token = auth.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    return next();
  } catch (e) {
    return res.status(401).json({ message: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (!req.user) return res.status(401).end();
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin only' });
  return next();
}

// ------------------------- Multer for uploads -------------------------
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, path.join(__dirname, 'uploads'));
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.round(Math.random()*1E9) + ext);
  }
});
const upload = multer({ storage });

// ------------------------- Routes -------------------------

// Auth: signup (employee) and login
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { empId, email, password, name } = req.body;
    if (!email || !password) return res.status(400).json({ message: 'email and password required' });
    if (await User.findOne({ email })) return res.status(400).json({ message: 'User already exists' });
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ empId, email, password: hashed, role: 'employee', name: name || email.split('@')[0] });
    return res.json({ message: 'Created', user: { id: user._id, email: user.email } });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password, role } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Invalid credentials' });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(400).json({ message: 'Invalid credentials' });
    if (role && user.role !== role) return res.status(403).json({ message: 'Role mismatch' });
    const token = jwt.sign({ id: user._id, email: user.email, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    return res.json({ token, user: { email: user.email, role: user.role, name: user.name } });
  } catch(e) {
    console.error(e);
    return res.status(500).json({ message: 'Server error' });
  }
});

// Get current user (auth)
app.get('/api/me', authMiddleware, async (req, res) => {
  const u = await User.findById(req.user.id).select('-password');
  res.json(u);
});

// Menu endpoints
app.get('/api/menu', async (req, res) => {
  const menu = await WeeklyMenu.find();
  res.json(menu);
});

app.put('/api/menu/:day', authMiddleware, adminOnly, async (req, res) => {
  const day = req.params.day;
  const updates = req.body; // Breakfast, Lunch, snacks, Dinner
  const item = await WeeklyMenu.findOneAndUpdate({ day }, updates, { new: true, upsert: true });
  res.json(item);
});

// Meal responses
app.post('/api/meals/respond', authMiddleware, async (req, res) => {
  // body: { dateString: '2025-11-05', meal: 'Breakfast', response: 'yes' }
  const { dateString, meal, response } = req.body;
  if (!dateString || !meal || !response) return res.status(400).json({ message: 'Missing fields' });
  // Upsert user's response for that date and meal
  let doc = await MealResponse.findOne({ user: req.user.id, dateString, meal });
  if (doc) {
    doc.response = response;
    await doc.save();
  } else {
    doc = await MealResponse.create({ user: req.user.id, dateString, meal, response });
  }
  res.json({ message: 'Saved', doc });
});

app.get('/api/meals/counts', authMiddleware, async (req, res) => {
  // Admin can see counts for a given date (date query param) otherwise user's own responses
  const date = req.query.date || new Date().toISOString().slice(0,10);
  if (req.user.role === 'admin') {
    const docs = await MealResponse.find({ dateString: date });
    const counts = { Breakfast:{yes:0,no:0}, Lunch:{yes:0,no:0}, snacks:{yes:0,no:0}, Dinner:{yes:0,no:0} };
    docs.forEach(d => { counts[d.meal][d.response]++; });
    return res.json({ date, counts });
  } else {
    const docs = await MealResponse.find({ dateString: date, user: req.user.id });
    return res.json({ date, responses: docs });
  }
});

// Feedback
app.post('/api/feedback', authMiddleware, async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ message: 'Text required' });
  const fb = await Feedback.create({ user: req.user.id, text });
  res.json({ message: 'Thanks', fb });
});

app.get('/api/feedbacks', authMiddleware, adminOnly, async (req, res) => {
  const f = await Feedback.find().populate('user', 'email name');
  res.json(f);
});

// Campaigns
app.get('/api/campaigns', async (req, res) => {
  const c = await Campaign.find();
  res.json(c);
});

app.post('/api/campaigns', authMiddleware, adminOnly, upload.single('image'), async (req, res) => {
  const { name, description } = req.body;
  const imgPath = req.file ? '/uploads/' + req.file.filename : null;
  const c = await Campaign.create({ name, description, imgPath, createdBy: req.user.id });
  res.json(c);
});

// Upload helper (for client-side upload)
app.post('/api/upload', authMiddleware, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file' });
  return res.json({ path: '/uploads/' + req.file.filename });
});

// Simple admin-only broadcast (festival message)
app.post('/api/broadcast', authMiddleware, adminOnly, async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ message: 'Message required' });
  // In prod: integrate with email/sms/push. Here we store as feedback-like notifications or just return success.
  // We'll just echo back for the demo.
  return res.json({ message: 'Broadcast simulated', broadcast: message });
});

// ------------------------- Start -------------------------
app.listen(PORT, () => {
  console.log('Server listening on port', PORT);
});


// ------------------------- package.json -------------------------

/*
Save the following JSON as package.json in the same folder and run npm install

{
  "name": "karmic-backend",
  "version": "1.0.0",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "dev": "nodemon server.js"
  },
  "dependencies": {
    "bcrypt": "^5.1.0",
    "cors": "^2.8.5",
    "dotenv": "^16.0.0",
    "express": "^4.18.2",
    "jsonwebtoken": "^9.0.0",
    "mongoose": "^7.0.0",
    "multer": "^1.4.5"
  },
  "devDependencies": {
    "nodemon": "^2.0.22"
  }
}
*/

// ------------------------- .env.example -------------------------
/*
MONGO_URI=mongodb://localhost:27017/karmic
JWT_SECRET=change_this_to_a_strong_secret
PORT=4000
*/

/*
Front-end integration notes (quick):
- Replace localStorage usage by calling the API endpoints.
- Example: signup -> POST /api/auth/signup with JSON { empId, email, password }
- login -> POST /api/auth/login and save token in localStorage (key: token)
- For authenticated requests, add header: Authorization: Bearer <token>
- GET /api/menu -> returns an array of weekly menu items
- POST /api/meals/respond -> { dateString: 'YYYY-MM-DD', meal: 'Breakfast', response: 'yes' }
- GET /api/meals/counts?date=YYYY-MM-DD -> admin sees totals
- POST /api/feedback -> { text }
- GET /api/campaigns -> returns campaigns with imgPath; prefix server origin
- For uploading campaign images use form-data to /api/campaigns (field 'image')

If you want, I can:
- adapt your front-end JS to call these APIs (I can modify your HTML/JS to fetch from backend)
- split the backend into modules/files
- add validations and tests
*/
