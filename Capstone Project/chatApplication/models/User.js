const mongoose = require('mongoose');
const bcrypt = require('bcryptjs'); // for password hashing 
//for saving your password securely intd DB.

const userSchema = new mongoose.Schema({
    username: {
        type:String,
        required: true,
        unique: true,
    },
    password:{
        type:String,
        required: true,
    },
    // E2EE: public ECDH key (base64). The private key never leaves the user's browser.
    publicKey:{
        type:String,
        default:null,
    },
    createdAt:{
       type:Date,
        default: Date.now,
    }
})

userSchema.methods.comparePassword = async function(password){
    return bcrypt.compare(password, this.password);
}

const User = mongoose.model("User", userSchema);
module.exports = User;