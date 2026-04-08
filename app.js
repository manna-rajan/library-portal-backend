require('dotenv').config({ path: './fine.env' });
const cors = require('cors');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const axios = require('axios');
const crypto = require('crypto');

const app = express();
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));
const saltRounds = 10;

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
const CASHFREE_API_URL = process.env.CASHFREE_API_URL || 'https://sandbox.cashfree.com/pg';

// Centralized business logic constants
const FINE_GRACE_PERIOD_DAYS = 4;
const FINE_PER_DAY = 2;

const hashPassword = async (password) => {
    return await bcrypt.hash(password, saltRounds);
}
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
        const { adminId, ...bookData } = req.body;

        if (!adminId || !mongoose.Types.ObjectId.isValid(adminId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Admin access required." });
        }

        const admin = await adminModel.findById(adminId);
        if (!admin) {
            return res.status(403).json({ status: "error", message: "Forbidden: Admin not found." });
        }

        // Use only the book data to create the new book model
        const book = new bookModel(bookData);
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

        if (!readerId || !mongoose.Types.ObjectId.isValid(readerId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Reader access required." });
        }

        const reader = await readerModel.findById(readerId);
        if (!reader) {
            return res.status(403).json({ status: "error", message: "Forbidden: Reader not found." });
        }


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
        const { borrowingId, readerId } = req.body;

        if (!readerId || !mongoose.Types.ObjectId.isValid(readerId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Reader access required." });
        }

        const borrowing = await borrowingModel.findOne({ _id: borrowingId, status: 'active' }).populate('bookId', 'title');
        if (!borrowing) {
            return res.status(404).json({ status: "error", message: "Active borrowing record not found." });
        }

        // Security Check: Ensure the user returning the book is the one who borrowed it.
        if (borrowing.readerId.toString() !== readerId) {
            return res.status(403).json({ status: "error", message: "Forbidden: You do not have permission to return this book." });
        }

        // Update borrowing status and increment book quantity.
        borrowing.status = 'returned';
        const returnDate = new Date();
        borrowing.returnDate = returnDate;

        // Calculate Fine immediately
        const dueDate = new Date(borrowing.dueDate);
        const returnDateObj = new Date(returnDate);
        returnDateObj.setHours(0, 0, 0, 0);
        dueDate.setHours(0, 0, 0, 0);

        const timeDifference = returnDateObj.getTime() - dueDate.getTime();
        const daysOverdue = Math.max(0, Math.floor(timeDifference / (1000 * 3600 * 24)));

        if (daysOverdue > FINE_GRACE_PERIOD_DAYS) {
            const fineAmount = daysOverdue * FINE_PER_DAY;
            const reason = `Late return for book: ${borrowing.bookId.title}. Overdue by ${daysOverdue} days.`;


            await fineModel.create({ readerId: borrowing.readerId, amount: fineAmount, reason, status: 'outstanding' });
        }

        await bookModel.findByIdAndUpdate(borrowing.bookId._id, { $inc: { quantity: 1 } });

        // After processing, get the current total fine for the user to return to the client
        const fines = await fineModel.find({ readerId: borrowing.readerId, status: 'outstanding' });
        const totalFine = fines.reduce((sum, fine) => sum + fine.amount, 0);

        await borrowing.save();
        res.json({ status: "success", message: "Book return processed.", data: { totalFine } });
    } catch (e) {
        console.log("Error returning book:", e);
        res.status(500).json({ status: "error", message: "Failed to return book." });
    }
});

// Endpoint to fetch all active borrowings for a specific reader.
app.post("/borrowings", async (req, res) => {
    try {
        const { readerId } = req.body;

        if (!readerId || !mongoose.Types.ObjectId.isValid(readerId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Reader access required." });
        }

        const reader = await readerModel.findById(readerId);
        if (!reader) {
            return res.status(403).json({ status: "error", message: "Forbidden: Reader not found." });
        }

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

        if (!readerId || !mongoose.Types.ObjectId.isValid(readerId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Reader access required." });
        }

        const reader = await readerModel.findById(readerId);
        if (!reader) {
            return res.status(403).json({ status: "error", message: "Forbidden: Reader not found." });
        }

        // Fetch all outstanding fines for the reader.
        const fines = await fineModel.find({ readerId: readerId, status: 'outstanding' });
        const totalFine = fines.reduce((sum, fine) => sum + fine.amount, 0);
        res.json({ status: 'success', data: fines, total: totalFine });
    } catch (e) {
        console.log("Error fetching fines:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch fines." });
    }
});

// Admin endpoint to fetch all borrowing records from all users.
app.post("/admin/borrowings", async (req, res) => {
    try {
        const { adminId } = req.body;
        if (!adminId || !mongoose.Types.ObjectId.isValid(adminId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Admin access required." });
        }

        const admin = await adminModel.findById(adminId);
        if (!admin) {
            return res.status(403).json({ status: "error", message: "Forbidden: Admin not found." });
        }

        const allBorrowings = await borrowingModel.find({})
            .populate('bookId', 'title author')
            .populate('readerId', 'name email')
            .sort({ borrowDate: -1 });
        res.json({ status: 'success', data: allBorrowings });
    } catch (e) {
        console.log("Error fetching all borrowings:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch all borrowings." });
    }
});

// Admin endpoint to fetch all fine records from all users.
app.post("/admin/fines", async (req, res) => {
    try {
        const { adminId } = req.body;
        if (!adminId || !mongoose.Types.ObjectId.isValid(adminId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Admin access required." });
        }

        const admin = await adminModel.findById(adminId);
        if (!admin) {
            return res.status(403).json({ status: "error", message: "Forbidden: Admin not found." });
        }

        const allFines = await fineModel.find({})
            .populate('readerId', 'name email')
            .sort({ _id: -1 });
        res.json({ status: 'success', data: allFines });
    } catch (e) {
        console.log("Error fetching all fines:", e);
        res.status(500).json({ status: "error", message: "Failed to fetch all fines." });
    }
});

// Admin endpoint to calculate potential fines for all currently active overdue books.
app.post("/admin/calculate-active-fines", async (req, res) => {
    try {
        const { adminId } = req.body;
        if (!adminId || !mongoose.Types.ObjectId.isValid(adminId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Admin access required." });
        }

        const admin = await adminModel.findById(adminId);
        if (!admin) {
            return res.status(403).json({ status: "error", message: "Forbidden: Admin not found." });
        }

        const activeBorrowings = await borrowingModel.find({ status: 'active' })
            .populate('bookId', 'title')
            .populate('readerId', 'name email');

        const overdueList = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        activeBorrowings.forEach(borrowing => {
            const dueDate = new Date(borrowing.dueDate);
            dueDate.setHours(0, 0, 0, 0);

            if (today > dueDate) {
                const timeDifference = today.getTime() - dueDate.getTime();
                const daysOverdue = Math.floor(timeDifference / (1000 * 3600 * 24));

                if (daysOverdue > FINE_GRACE_PERIOD_DAYS) {
                    const fineAmount = daysOverdue * FINE_PER_DAY;
                    overdueList.push({
                        borrowingId: borrowing._id,
                        bookTitle: borrowing.bookId.title,
                        readerName: borrowing.readerId.name,
                        readerEmail: borrowing.readerId.email,
                        dueDate: borrowing.dueDate,
                        daysOverdue: daysOverdue,
                        estimatedFine: fineAmount
                    });
                }
            }
        });

        res.json({ status: 'success', data: overdueList });
    } catch (e) {
        console.log("Error calculating active fines:", e);
        res.status(500).json({ status: "error", message: "Failed to calculate active fines." });
    }
});

// Creates a payment order with Cashfree to allow a user to pay their fines.
app.post("/create-payment-order", async (req, res) => {
    try {
        const { readerId } = req.body;

        if (!readerId || !mongoose.Types.ObjectId.isValid(readerId)) {
            return res.status(401).json({ status: "error", message: "Unauthorized: Reader access required." });
        }

        const reader = await readerModel.findById(readerId); // This now also serves as a validation check
        if (!reader) {
            return res.status(404).json({ status: "error", message: "Reader not found." });
        }

        // 1. Securely calculate the total fine amount on the server-side to prevent client-side manipulation.
        const finePipeline = await fineModel.aggregate([
            { $match: { readerId: new mongoose.Types.ObjectId(readerId), status: 'outstanding' } },
            { $group: { _id: null, totalAmount: { $sum: '$amount' } } }
        ]);

        const totalFine = finePipeline.length > 0 ? finePipeline[0].totalAmount : 0;


        if (totalFine <= 0) {
            return res.status(400).json({ status: "error", message: "No outstanding fines to pay." });
        }

        // Generate a unique order ID for this transaction.
        const order_id = `order_${crypto.randomBytes(12).toString('hex')}`;

        // Prepare the request payload for the Cashfree API.
        const options = {
            method: 'POST',
            url: `${CASHFREE_API_URL}/orders`,
            headers: {
                'accept': 'application/json',
                'x-api-version': '2023-08-01',
                'x-client-id': process.env.CASHFREE_APP_ID,
                'x-client-secret': process.env.CASHFREE_SECRET_KEY,
                'content-type': 'application/json'
            },
            data: {
                order_id: order_id,
                order_amount: parseFloat(totalFine.toFixed(2)),
                order_currency: 'INR',
                customer_details: {
                    customer_id: readerId,
                    customer_phone: reader.phone,
                    customer_email: reader.email
                },
                order_meta: {
                    return_url: `${FRONTEND_URL}/pay-fines?order_id={order_id}`
                }
            }
        };

        const response = await axios.request(options);

        // Send the response from Cashfree (which includes the payment_session_id) to the frontend.
        res.json({ status: "success", data: response.data });

    } catch (e) {
        console.error("Error creating payment order:", e.response?.data || e.message);
        res.status(500).json({
            status: "error",
            message: e.response?.data?.message || "Failed to create payment order."
        });
    }
});

// Verifies the status of a payment with Cashfree after the user returns from the payment gateway.
// This is a critical security step to confirm payment before clearing fines.
app.post("/verify-payment", async (req, res) => {
    try {
        const { order_id, readerId } = req.body;

        if (!order_id || !readerId) {
            return res.status(400).json({ status: "error", message: "Order ID and Reader ID are required." });
        }

        // Make a secure, server-to-server call to Cashfree to get the authoritative order status.
        const options = {
            method: 'GET',
            url: `${CASHFREE_API_URL}/orders/${order_id}`,
            headers: {
                'accept': 'application/json',
                'x-api-version': '2023-08-01',
                'x-client-id': process.env.CASHFREE_APP_ID,
                'x-client-secret': process.env.CASHFREE_SECRET_KEY
            }
        };

        const response = await axios.request(options);
        const order = response.data;

        // Security check: Ensure the customer ID in the order matches the reader ID from our database.
        if (order.customer_details.customer_id !== readerId) {
            return res.status(403).json({ status: "error", message: "Payment verification failed: Mismatched user." });
        }

        // If the payment was successful, mark all outstanding fines as 'paid' for that reader.
        if (order.order_status === "PAID") {
            // Prevent replay attacks: Check if this order ID has already been used to clear fines.
            const alreadyProcessed = await fineModel.findOne({ paymentId: order_id });

            if (!alreadyProcessed) {
                await fineModel.updateMany({ readerId: readerId, status: 'outstanding' }, { $set: { status: 'paid', paymentId: order_id } });
            }
        }

        res.json({ status: 'success', data: order });
    } catch (e) {
        console.error("Error verifying payment:", e.response?.data || e.message);
        res.status(500).json({
            status: "error",
            message: e.response?.data?.message || "Failed to verify payment status."
        });
    }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`Library portal server started on port ${PORT}`);
});