import { useEffect, useState } from "react";
import axios from "axios";
import dayjs from "dayjs";
import { e2ee, E2EE_ENABLED } from "../../services/e2eeClient";
import "./Messages.css";

function Messages({ selectedUser, refreshMessages, socket }) {

    const [messages, setMessages] = useState([]);
    const [fingerprint, setFingerprint] = useState("");

    const currentUser = localStorage.getItem("username");

    useEffect(() => {

        if (selectedUser) {
            getMessages();
        }

    }, [selectedUser, refreshMessages]);

    // useEffect(() => {

    //     if (!selectedUser) return;

    //     socket.on("receive_message", () => {
    //         getMessages();
    //     });

    //     return () => {
    //         socket.off("receive_message");
    //     };

    // }, [socket, selectedUser]);


    useEffect(() => {

    if (!selectedUser) return;

    socket.on("receive_message", (data) => {

        console.log("Socket event received:", data);

        if (
            (data.sender === selectedUser.username &&
             data.receiver === currentUser) ||

            (data.sender === currentUser &&
             data.receiver === selectedUser.username)
        ) {
            getMessages();
        }

    });

    return () => {

        socket.off("receive_message");

    };

}, [socket, selectedUser]);

    async function getMessages() {

        try {

            const response = await axios.get(
                `${import.meta.env.VITE_API_URL}/messages`,
                {
                    params: {
                        sender: currentUser,
                        receiver: selectedUser.username,
                    },
                }
            );

            console.log("Current User:", currentUser);
            console.log("Selected User:", selectedUser.username);
            console.log("Messages:", response.data);

            // Decrypt on this device (old plain-text messages pass through unchanged)
            const readable = E2EE_ENABLED
                ? await Promise.all(
                    response.data.map(async (m) => {
                        try {
                            return { ...m, message: await e2ee.decryptMessage(currentUser, m) };
                        } catch {
                            return { ...m, message: "🔒 Unable to decrypt this message" };
                        }
                    })
                )
                : response.data;

            setMessages(readable);

        }

        catch (error) {

            console.log(error);

        }

    }

    useEffect(() => {

        if (!E2EE_ENABLED || !selectedUser) return;

        let active = true;

        e2ee.getFingerprint(currentUser, selectedUser.username)
            .then((fp) => active && setFingerprint(fp))
            .catch(() => active && setFingerprint(""));

        return () => { active = false; };

    }, [selectedUser]);

    return (

        <div className="messages">

            {
                E2EE_ENABLED && fingerprint && (
                    <div className="e2ee-banner">
                        🔒 End-to-end encrypted · Security code: {fingerprint}
                    </div>
                )
            }

            {

                messages.map((message) => {

                    console.log(
                        "Current User:", currentUser,
                        "| Sender:", message.sender,
                        "| Receiver:", message.receiver
                    );

                    return (

                        <div
                            key={message._id}
                            className={
                                message.sender === currentUser
                                    ? "my-message"
                                    : "other-message"
                            }
                        >

                            <p>{message.message}</p>

                            <span>
                                {dayjs(message.createdAt).format("hh:mm A")}
                            </span>

                        </div>

                    );

                })

            }

        </div>

    );

}

export default Messages;