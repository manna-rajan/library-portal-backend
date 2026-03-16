require('dotenv').config({ path: './fine.env' });
const cors = require('cors');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const axios = require('axios');
const crypto = require('crypto');

const app = express();
app.use(cors());
const saltRounds = 10;

const FRONTEND_URL = 'http://localhost:3000';
const CASHFREE_API_URL = 'https://sandbox.cashfree.com/pg';

const hashPassword = async (password) => {
    return await bcrypt.hash(password, saltRounds);
}
const dns = require('node:dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

mongoose.connect(process.env.MONGO_URL).then(() => { console.log("Mongoose connected") }).catch((e) => console.log(e));

const adminSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, trim: true },
    password: { type: String, required: true }
})
const adminModel = mongoose.model("admin", adminSchema)

app.use(express.json());

// Generic handler for user signup (Admin or Reader).
const handleSignup = async (model, userType, req, res) => {
    try {
        const { password, email, name, phone } = req.body;
        const userExist = await model.findOne({ email });
        if (userExist) {
            return res.status(409).json({ status: "error", message: `${userType} with this email already exists.` });
        }
        const hashedPassword = await hashPassword(password);


        const userData = { name, email, password: hashedPassword };
        if (phone) userData.phone = phone;

        const user = new model(userData);
        await user.save();
        res.status(201).json({ status: "success", message: `${userType} created successfully` });
    } catch (e) {
        console.log(`${userType} signup error:`, e);
        if (e.name === 'ValidationError') {
            return res.status(400).json({ status: "error", message: e.message });
        }
        res.status(500).json({ status: "error", message: `Error creating ${userType.toLowerCase()}` });
    }
};

// Generic handler for user signin (Admin or Reader).
const handleSignin = async (model, userType, req, res) => {
    try {
        const { email, password } = req.body;
        const user = await model.findOne({ email });
        if (!user) {
            return res.status(401).json({ status: "error", message: "Invalid credentials." });
        }
        const passwordMatch = await bcrypt.compare(password, user.password);
        if (!passwordMatch) {
            return res.status(401).json({ status: "error", message: "Invalid credentials." });
        }
        const responsePayload = {
            status: "success",
            message: `${userType} logged in successfully`,
            name: user.name
        };
        responsePayload[`${userType.toLowerCase()}Id`] = user._id;
        res.json(responsePayload);
    } catch (e) {
        console.log(`${userType} signin error:`, e);
        res.status(500).json({ status: "error", message: `Error logging in ${userType.toLowerCase()}` });
    }
};

app.post("/admin-signup", (req, res) => handleSignup(adminModel, "Admin", req, res));
app.post("/admin-signin", (req, res) => handleSignin(adminModel, "Admin", req, res));

const readerSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, trim: true },
    password: { type: String, required: true },
    phone: { type: String, required: true }
})
const readerModel = mongoose.model("reader", readerSchema)

app.post("/reader-signup", (req, res) => handleSignup(readerModel, "Reader", req, res));
app.post("/reader-signin", (req, res) => handleSignin(readerModel, "Reader", req, res));

const bookSchema = new mongoose.Schema({
    link: { type: String, required: true },
    title: { type: String, required: true },
    author: { type: String, required: true },
    description: { type: String, required: true },
    genre: { type: String, required: true },
    quantity: { type: Number, required: true }
})
const bookModel = mongoose.model("book", bookSchema)

const fineSchema = new mongoose.Schema({
    readerId: { type: mongoose.Schema.Types.ObjectId, ref: "reader", required: true },
    amount: { type: Number, required: true },
    reason: { type: String, required: true },
    status: { type: String, enum: ['outstanding', 'paid'], default: 'outstanding' },
    paymentId: { type: String }
})
const fineModel = mongoose.model("fine", fineSchema)

const borrowingSchema = new mongoose.Schema({
    readerId: { type: mongoose.Schema.Types.ObjectId, ref: "reader", required: true },
    bookId: { type: mongoose.Schema.Types.ObjectId, ref: "book", required: true },
    borrowDate: { type: Date, default: Date.now },
    dueDate: { type: Date, required: true },
    returnDate: { type: Date },
    status: { type: String, enum: ['active', 'returned'], default: 'active' }
});
const borrowingModel = mongoose.model("borrowing", borrowingSchema);

app.post("/add-book", async (req, res) => {
    try {
        const input = req.body;
        const book = new bookModel(input);
        await book.save();
        res.status(201).json({ status: "success", message: "Book added successfully.", data: book });
    } catch (e) {
        console.log("Error adding book:", e);
        if (e.name === 'ValidationError') {
            return res.status(400).json({ status: "error", message: e.message });
        }
        res.status(500).json({ status: "error", message: "Failed to add book." });
    }
})
app.post("/books", async (req, res) => {
    try {
        const books = await bookModel.find();
        res.json(books);
    } catch (e) {
        console.log("Error fetching books:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch books." });
    }
})
