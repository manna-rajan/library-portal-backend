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

app.post("/books/borrow-multiple", async (req, res) => {
    try {
        const { readerId, bookIds } = req.body;

        if (!bookIds || !Array.isArray(bookIds) || bookIds.length === 0) {
            return res.status(400).json({ status: "error", message: "No book IDs provided." });
        }

        // Validate all books before proceeding
        const books = await bookModel.find({ '_id': { $in: bookIds } });
        if (books.length !== bookIds.length) {
            return res.status(404).json({ status: "error", message: "One or more selected books could not be found." });
        }
        for (const book of books) {
            if (book.quantity < 1) {
                return res.status(409).json({ status: "error", message: `Book "${book.title}" is out of stock.` });
            }
        }

        // Process each book
        const borrowedBooks = [];
        for (const bookId of bookIds) {
            const book = books.find(b => b._id.toString() === bookId);
            await bookModel.findByIdAndUpdate(bookId, { $inc: { quantity: -1 } });

            const dueDate = new Date();
            dueDate.setDate(dueDate.getDate() + 30);

            const borrowing = new borrowingModel({ readerId, bookId, dueDate });
            await borrowing.save();
            borrowedBooks.push(borrowing);
        }

        res.json({ status: "success", message: "All selected books borrowed successfully.", data: borrowedBooks });

    } catch (e) {
        console.log("Error borrowing multiple books:", e);
        res.status(500).json({ status: "error", message: "Failed to borrow books." });
    }
});

// Endpoint for a reader to return a borrowed book.
app.post("/books/return", async (req, res) => {
    try {
        const { borrowingId } = req.body;

        const borrowing = await borrowingModel.findOne({ _id: borrowingId, status: 'active' }).populate('bookId', 'title');
        if (!borrowing) {
            return res.status(404).json({ status: "error", message: "Active borrowing record not found." });
        }

        // Update borrowing status and increment book quantity.
        borrowing.status = 'returned';
        const returnDate = new Date();
        borrowing.returnDate = returnDate;

        // Calculate Fine immediately
        const gracePeriodDays = 4;
        const finePerDay = 2;


        const dueDate = new Date(borrowing.dueDate);
        const returnDateObj = new Date(returnDate);
        returnDateObj.setHours(0, 0, 0, 0);
        dueDate.setHours(0, 0, 0, 0);

        const timeDifference = returnDateObj.getTime() - dueDate.getTime();
        const daysOverdue = Math.max(0, Math.floor(timeDifference / (1000 * 3600 * 24)));

        if (daysOverdue > gracePeriodDays) {
            const fineAmount = daysOverdue * finePerDay;
            const reason = `Late return for book: ${borrowing.bookId.title}. Overdue by ${daysOverdue} days.`;


            await fineModel.create({ readerId: borrowing.readerId, amount: fineAmount, reason, status: 'outstanding' });
        }

        await bookModel.findByIdAndUpdate(borrowing.bookId._id, { $inc: { quantity: 1 } });

        await borrowing.save();
        res.json({ status: "success", message: "Book return processed." });
    } catch (e) {
        console.log("Error returning book:", e);
        res.status(500).json({ status: "error", message: "Failed to return book." });
    }
});

// Endpoint to fetch all active borrowings for a specific reader.
app.post("/borrowings", async (req, res) => {
    try {
        const { readerId } = req.body;
        const borrowings = await borrowingModel.find({ readerId: readerId, status: 'active' })
            .populate('bookId', 'title author link');
        res.json({ status: 'success', data: borrowings });
    } catch (e) {
        console.log("Error fetching borrowings:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch borrowings." });
    }
});

// Endpoint to fetch all fines and the total fine amount for a specific reader.
app.post("/fines", async (req, res) => {
    try {
        const { readerId } = req.body;

        // Fetch all outstanding fines for the reader.
        const fines = await fineModel.find({ readerId: readerId, status: 'outstanding' });
        const totalFine = fines.reduce((sum, fine) => sum + fine.amount, 0);
        res.json({ status: 'success', data: fines, total: totalFine });
    } catch (e) {
        console.log("Error fetching fines:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch fines." });
    }
});
