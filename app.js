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
