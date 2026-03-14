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
