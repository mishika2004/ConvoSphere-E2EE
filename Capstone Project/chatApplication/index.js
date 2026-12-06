const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const dotenv = require("dotenv");
const authRoutes = require("./routes/auth");
const {Server} = require("socket.io");
const http = require("http");
const Messages = require("./models/Messages");
const User = require("./models/User");

dotenv.config();
const app = express();
const server = http.createServer(app);


const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

//app.use(cors());
app.use(
  cors({
    origin: process.env.CLIENT_URL,
    methods: ["GET", "POST"],
    credentials: true,
  })
);
app.use(express.json());

mongoose.connect(process.env.MONGO_URI)
.then(()=>console.log("Mongodb Connected"))
.catch((error) => console.log(error));

app.use("/auth", authRoutes);

//socket io login -- listens for a new client connection on a server
io.on("connection", (socket) => {
    console.log("User connected", socket.id);

    socket.on("send_message", async(data)=> {
        const {sender, receiver, message} = data;
        const newMessage = new Messages({sender, receiver, message});
        await newMessage.save();
        socket.broadcast.emit("receive_message", data);
    });

    // for receiving the message
    //for emitting the message to the receiver

    //user started typing
    socket.on("typing", (data) => {
        socket.broadcast.emit("user_typing", data);
    });

    //user stopped typing
    socket.on("stop_typing", () => {
        socket.broadcast.emit("user_stopped_typing");
    });
   
    socket.on("disconnect", () => {
         console.log("User disconnected", socket.id);
    });
});


//get all message from the user ... we need to make a list of all messages between the sender and receiver
app.get("/messages", async(req, res) => {
    const {sender, receiver} = req.query;
    try{
       const messages = await Messages.find({
           $or:[
            {sender, receiver}, 
            {sender: receiver, receiver: sender}
        ],
       }).sort({createdAt: 1}); 
       //sort by createdAt in ascending order oldest message first
       res.json(messages);
    }
    catch(error){
         res.status(500).json({message: "Error fetching messages"});
    }
});


//API for fetching all users
app.get("/users", async(req,res) => {
    const {currentUser} = req.query;
    try{
        const users = await User.find({username: {$ne: currentUser}}).select("-password");
        res.json(users);
    }
    catch(error){
        res.status(500).json({message:"Error fetching users"});
    }
})
// ---- E2EE public-key directory (the server stores PUBLIC keys only) ----
// POST is used (not PUT) because the CORS config above only allows GET and POST.
app.post("/keys", async(req, res) => {
    const {username, publicKey} = req.body;
    // an uncompressed P-256 point is 65 bytes -> 88 base64 characters (87 + one "=")
    if (typeof username !== "string" || typeof publicKey !== "string" || !/^[A-Za-z0-9+/]{87}=$/.test(publicKey)) {
        return res.status(400).json({message: "Invalid key"});
    }
    try{
        const user = await User.findOneAndUpdate({username}, {publicKey});
        if(!user) return res.status(404).json({message: "User not found"});
        res.json({success: true});
    }
    catch(error){
        res.status(500).json({message: "Error saving key"});
    }
});

app.get("/keys/:username", async(req, res) => {
    try{
        const user = await User.findOne({username: req.params.username}).select("publicKey");
        if(!user || !user.publicKey) return res.status(404).json({message: "No key"});
        res.json({publicKey: user.publicKey});
    }
    catch(error){
        res.status(500).json({message: "Error fetching key"});
    }
});

const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
    res.json({
        success: true,
        message: "ConvoSphere Backend is running ",
    });
});
server.listen(PORT, () => console.log(`Server running on port ${PORT}`))