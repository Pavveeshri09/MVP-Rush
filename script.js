
const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

// ==========================================
// GAME SETTINGS
// ==========================================

const WORLD_WIDTH = 3000;
const GROUND_Y = 370;
const GRAVITY = 0.7;

const MAX_HEALTH = 100;
const ZOMBIE_DAMAGE = 25;
const HEAL_AMOUNT = 50;
const SURVIVE_FRAMES = 5 * 60 * 60; // 5 minutes at 60 updates a second
const MAX_ENERGY = 100;
const ENERGY_DRAIN = 0.4;           // while running (about 4 seconds)
const ENERGY_REGEN = 0.25;          // while not running
const ENERGY_RECOVERED = 25;        // needed to run again after running out
const HIDE_CALM_FRAMES = 180;   // 3 seconds hidden
const ESCAPE_CALM_FRAMES = 300; // 5 seconds quiet and far away

const hidingSpots = [
    { x: 700, width: 80 },
    { x: 1450, width: 80 }
];

const exitDoor = { x: 2850, width: 60, height: 90 };

// ==========================================
// GAME STATE (filled by resetGame)
// ==========================================

let player, zombies, crates, inventory;
let cameraX, packAlert, calmTimer, gameState, message, messageTimer, timeLeft, endReason;

function resetGame() {
    player = {
        x: 100,
        y: GROUND_Y - 60,
        width: 35,
        height: 60,
        speed: 4,
        velocityY: 0,
        jumping: false,
        hidden: false,
        noise: 0,
        noiseTimer: 0,
        health: MAX_HEALTH,
        energy: MAX_ENERGY,
        exhausted: false,
        hurtTimer: 0
    };

    zombies = [
        { x: 500, direction: 1, left: 450, right: 650, speed: 1 },
        { x: 850, direction: -1, left: 750, right: 950, speed: 1.2 },
        { x: 1200, direction: 1, left: 1100, right: 1350, speed: 1.1 }
    ];

    crates = [
        { x: 1000, type: "medkit", collected: false },
        { x: 1800, type: "battery", collected: false },
        { x: 2300, type: "keycard", collected: false }
    ];

    inventory = { medkits: 0, batteries: 0, accessCard: false };

    cameraX = 0;
    packAlert = false;
    calmTimer = 0;
    gameState = "playing"; // "playing", "dead" or "won"
    message = "Survive for 5 minutes until rescue arrives";
    timeLeft = SURVIVE_FRAMES;
    endReason = "";
    messageTimer = 240;
}

function showMessage(text) {
    message = text;
    messageTimer = 150;
}

// ==========================================
// KEYBOARD CONTROLS
// ==========================================

// e.code is the physical key, so Shift and Caps Lock don't break WASD
const keys = {};

document.addEventListener("keydown", (e) => {
    keys[e.code] = true;

    if (e.code === "Space" || e.code.startsWith("Arrow")) {
        e.preventDefault();
    }

    if (e.repeat) return;

    if (gameState !== "playing") {
        if (e.code === "KeyR") resetGame();
        return;
    }

    if (e.code === "KeyE") interact();
    if (e.code === "KeyH") useMedkit();
});

document.addEventListener("keyup", (e) => {
    keys[e.code] = false;
});

// Stop the player running on if the window loses focus
window.addEventListener("blur", () => {
    for (const code in keys) keys[code] = false;
});

// ==========================================
// PLAYER MOVEMENT
// ==========================================

function updatePlayer() {

    if (player.hurtTimer > 0) player.hurtTimer--;

    if (player.hidden) {
        player.noise = 0;
        player.noiseTimer = 0;
        recoverEnergy();
        return;
    }

    let movement = 0;

    const crouching = keys["ArrowDown"] || keys["KeyS"];
    const shift = keys["ShiftLeft"] || keys["ShiftRight"];

    if (keys["ArrowRight"] || keys["KeyD"]) movement = 1;
    if (keys["ArrowLeft"] || keys["KeyA"]) movement = -1;

    const running = shift && movement !== 0 && !crouching && !player.exhausted;

    if (running) {
        player.energy = Math.max(0, player.energy - ENERGY_DRAIN);
        if (player.energy === 0) {
            player.exhausted = true;
            showMessage("Exhausted! Catch your breath");
        }
    } else {
        recoverEnergy();
    }

    if (crouching) {
        player.speed = 1.5;
        player.noise = movement !== 0 ? 5 : 0;
    } else if (movement !== 0) {
        player.speed = running ? 7 : 4;
        player.noise = running ? 80 : 25;
    } else {
        player.noise = 0;
    }

    player.x += movement * player.speed;
    player.x = Math.max(0, Math.min(player.x, WORLD_WIDTH - player.width));

    // JUMPING
    if ((keys["Space"] || keys["ArrowUp"] || keys["KeyW"]) && !player.jumping) {
        player.velocityY = -13;
        player.jumping = true;
        player.noiseTimer = 15;
    }

    // Jump noise now lasts for the whole timer
    if (player.noiseTimer > 0) {
        player.noise = 100;
        player.noiseTimer--;
    }

    player.y += player.velocityY;
    player.velocityY += GRAVITY;

    if (player.y + player.height >= GROUND_Y) {
        player.y = GROUND_Y - player.height;
        player.velocityY = 0;
        player.jumping = false;
    }

    // CAMERA FOLLOW
    cameraX = player.x - canvas.width / 2;
    cameraX = Math.max(0, Math.min(cameraX, WORLD_WIDTH - canvas.width));
}

function recoverEnergy() {
    player.energy = Math.min(MAX_ENERGY, player.energy + ENERGY_REGEN);
    if (player.energy >= ENERGY_RECOVERED) player.exhausted = false;
}

// ==========================================
// ZOMBIE AI
// ==========================================

function patrol(zombie) {
    // Also walks a zombie back home after a chase
    if (zombie.x >= zombie.right) zombie.direction = -1;
    if (zombie.x <= zombie.left) zombie.direction = 1;

    zombie.x += zombie.direction * zombie.speed;
}

function distanceTo(zombie) {
    return Math.abs(player.x + player.width / 2 - (zombie.x + 20));
}

function hearingRadius() {
    if (player.noise >= 100) return 400;
    if (player.noise >= 60) return 360;
    if (player.noise >= 20) return 220;
    if (player.noise > 0) return 80;
    return 0;
}

function updateZombies() {

    // DETECTION
    if (!player.hidden) {
        for (const zombie of zombies) {
            const distance = distanceTo(zombie);
            const smelled = distance <= 100;
            const heard = player.noise > 0 && distance <= hearingRadius();

            if (smelled || heard) {
                packAlert = true;
            }
        }
    }

    // HORDE CALMING DOWN
    if (packAlert) {
        const quietAndFar =
            player.noise <= 5 &&
            zombies.every((zombie) => distanceTo(zombie) > 300);

        if (player.hidden || quietAndFar) {
            calmTimer++;
        } else {
            calmTimer = 0;
        }

        const needed = player.hidden ? HIDE_CALM_FRAMES : ESCAPE_CALM_FRAMES;

        if (calmTimer >= needed) {
            packAlert = false;
            calmTimer = 0;
            showMessage("The horde lost your trail");
        }
    }

    // MOVEMENT
    for (const zombie of zombies) {
        if (packAlert && !player.hidden) {
            const gap = player.x - zombie.x;

            if (Math.abs(gap) > 2) {
                zombie.x += Math.sign(gap) * zombie.speed * 1.8;
            }
        } else {
            patrol(zombie);
        }
    }
}

// ==========================================
// DAMAGE AND HEALING
// ==========================================

function checkZombieHits() {

    if (player.hidden || player.hurtTimer > 0) return;

    for (const zombie of zombies) {
        const touching =
            player.x < zombie.x + 40 &&
            player.x + player.width > zombie.x &&
            player.y + player.height > GROUND_Y - 55; // jumping over is safe

        if (touching) {
            player.health = Math.max(0, player.health - ZOMBIE_DAMAGE);
            player.hurtTimer = 60; // 1 second of protection
            packAlert = true;

            if (player.health === 0) {
                gameState = "dead";
                endReason = "The horde got you";
            }
            return;
        }
    }
}

function useMedkit() {
    if (inventory.medkits === 0) {
        showMessage("No medkits");
        return;
    }

    if (player.health === MAX_HEALTH) {
        showMessage("Health is already full");
        return;
    }

    inventory.medkits--;
    player.health = Math.min(MAX_HEALTH, player.health + HEAL_AMOUNT);
    showMessage("Medkit used");
}

// ==========================================
// INTERACTION: HIDING, SCAVENGING, EXIT
// ==========================================

function interact() {

    if (player.hidden) {
        player.hidden = false;
        return;
    }

    // HIDING SPOTS
    for (const spot of hidingSpots) {
        if (Math.abs(player.x - spot.x) < 65 && !player.jumping) {
            player.hidden = true;
            player.noise = 0;
            return;
        }
    }

    // CRATES
    for (const crate of crates) {
        if (!crate.collected && Math.abs(player.x - crate.x) < 65) {
            crate.collected = true;

            if (crate.type === "medkit") {
                inventory.medkits++;
                showMessage("Medkit found - press H to use it");
            } else if (crate.type === "battery") {
                inventory.batteries++;
                showMessage("Battery found");
            } else if (crate.type === "keycard") {
                inventory.accessCard = true;
                showMessage("Access card found - get to the exit!");
            }

            return;
        }
    }

    // EXIT DOOR
    if (Math.abs(player.x - exitDoor.x) < 65) {
        if (inventory.accessCard) {
            gameState = "won";
            endReason = "You escaped through the exit";
        } else {
            showMessage("Locked - you need the access card");
        }
    }
}

// ==========================================
// DRAWING
// ==========================================

function drawBackground() {

    // SKY
    ctx.fillStyle = "#19252d";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // BUILDINGS
    for (let x = 0; x < WORLD_WIDTH; x += 250) {

        const screenX = x - cameraX;

        if (screenX < -250 || screenX > canvas.width) continue;

        ctx.fillStyle = "#26343b";
        ctx.fillRect(screenX, 180, 190, 190);

        ctx.fillStyle = "#d1a94a";

        for (let wx = 15; wx < 180; wx += 40) {
            ctx.fillRect(screenX + wx, 205, 15, 20);
            ctx.fillRect(screenX + wx, 250, 15, 20);
        }
    }

    // GROUND
    ctx.fillStyle = "#343b3e";
    ctx.fillRect(0, GROUND_Y, canvas.width, 80);

    ctx.fillStyle = "#62696a";
    ctx.fillRect(0, GROUND_Y, canvas.width, 5);
}

function drawExit() {
    const screenX = exitDoor.x - cameraX;
    const top = GROUND_Y - exitDoor.height;

    ctx.fillStyle = inventory.accessCard ? "#2f9e5b" : "#8a2f2f";
    ctx.fillRect(screenX, top, exitDoor.width, exitDoor.height);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 14px Arial";
    ctx.fillText("EXIT", screenX + 14, top - 10);
}

function drawPlayer() {

    if (player.hidden) return;

    // Blink after being hit
    if (player.hurtTimer % 10 >= 5) return;

    const screenX = player.x - cameraX;

    ctx.fillStyle = "#55c9a0";
    ctx.fillRect(screenX, player.y, player.width, player.height);

    // HEAD
    ctx.fillStyle = "#e5b98b";
    ctx.beginPath();
    ctx.arc(screenX + 17, player.y + 8, 10, 0, Math.PI * 2);
    ctx.fill();

    // EYES
    ctx.fillStyle = "#111111";
    ctx.fillRect(screenX + 22, player.y + 6, 3, 3);
}

function drawZombies() {

    for (const zombie of zombies) {

        const screenX = zombie.x - cameraX;

        if (screenX < -50 || screenX > canvas.width + 50) continue;

        ctx.fillStyle = "#8eb34d";
        ctx.fillRect(screenX, GROUND_Y - 55, 40, 55);

        ctx.fillStyle = packAlert ? "#ff3333" : "#d9e6b5";
        ctx.fillRect(screenX + 8, GROUND_Y - 48, 7, 7);
        ctx.fillRect(screenX + 25, GROUND_Y - 48, 7, 7);
    }
}

function drawHidingSpots() {

    for (const spot of hidingSpots) {

        const screenX = spot.x - cameraX;

        ctx.fillStyle = "#465c6b";
        ctx.fillRect(screenX, GROUND_Y - 55, spot.width, 55);

        ctx.fillStyle = "#b7d3df";
        ctx.font = "12px Arial";
        ctx.fillText("HIDE", screenX + 20, GROUND_Y - 65);
    }
}

function drawCrates() {

    for (const crate of crates) {

        if (crate.collected) continue;

        const screenX = crate.x - cameraX;

        ctx.fillStyle = "#a87839";
        ctx.fillRect(screenX, GROUND_Y - 35, 35, 35);

        ctx.fillStyle = "#ffffff";
        ctx.font = "11px Arial";
        ctx.fillText("E", screenX + 12, GROUND_Y - 45);
    }
}

function drawHUD() {

    ctx.textAlign = "left";

    // NOISE
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 15px Arial";
    ctx.fillText("NOISE: " + player.noise, 20, 25);

    ctx.fillStyle = "#333333";
    ctx.fillRect(20, 33, 150, 12);
    ctx.fillStyle = player.noise >= 60 ? "#ff4444" : "#62d68b";
    ctx.fillRect(20, 33, player.noise * 1.5, 12);

    // HEALTH
    ctx.fillStyle = "#ffffff";
    ctx.fillText("HEALTH: " + player.health, 20, 68);

    ctx.fillStyle = "#333333";
    ctx.fillRect(20, 76, 150, 12);
    ctx.fillStyle = player.health > 25 ? "#62d68b" : "#ff4444";
    ctx.fillRect(20, 76, player.health * 1.5, 12);

    // ENERGY
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 15px Arial";
    ctx.fillText("ENERGY: " + Math.floor(player.energy), 20, 111);

    ctx.fillStyle = "#333333";
    ctx.fillRect(20, 119, 150, 12);
    ctx.fillStyle = player.exhausted ? "#ff9933" : "#4db8ff";
    ctx.fillRect(20, 119, player.energy * 1.5, 12);

    // TIMER
    ctx.textAlign = "center";
    ctx.font = "bold 22px Arial";
    ctx.fillStyle = timeLeft <= 30 * 60 ? "#ffcc33" : "#ffffff";
    ctx.fillText("TIME " + formatTime(timeLeft), canvas.width / 2, 55);
    ctx.textAlign = "left";

    // HORDE STATUS
    ctx.font = "bold 16px Arial";

    if (player.hidden) {
        ctx.fillStyle = "#65e6a0";
        ctx.fillText("HIDDEN - UNDETECTED", 350, 25);
    } else if (packAlert) {
        ctx.fillStyle = "#ff3333";
        ctx.fillText("HORDE ALERT!", 350, 25);
    } else {
        ctx.fillStyle = "#65d879";
        ctx.fillText("HORDE UNAWARE", 350, 25);
    }

    // INVENTORY
    ctx.fillStyle = "#ffffff";
    ctx.font = "14px Arial";
    ctx.fillText("MEDKITS: " + inventory.medkits, 700, 25);
    ctx.fillText("BATTERIES: " + inventory.batteries, 700, 45);
    ctx.fillText("ACCESS CARD: " + (inventory.accessCard ? "YES" : "NO"), 700, 65);

    // INSTRUCTIONS
    ctx.fillStyle = "#dddddd";
    ctx.font = "12px Arial";
    ctx.fillText(
        "A/D: MOVE | SHIFT: RUN | S: CROUCH | W/SPACE: JUMP | E: INTERACT | H: HEAL",
        20,
        430
    );

    ctx.textAlign = "center";

    if (messageTimer > 0) {
        ctx.fillStyle = "#ffe08a";
        ctx.font = "bold 15px Arial";
        ctx.fillText(message, canvas.width / 2, 130);
    }

    if (player.hidden) {
        ctx.fillStyle = "#65e6a0";
        ctx.font = "bold 18px Arial";
        ctx.fillText("YOU ARE HIDING - PRESS E TO EXIT", canvas.width / 2, 100);
    }

    ctx.textAlign = "left";
}

function formatTime(frames) {
    const seconds = Math.ceil(frames / 60);
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function drawEndScreen() {

    if (gameState === "playing") return;

    const won = gameState === "won";
    const color = won ? "#65e6a0" : "#ff3333";
    const middle = canvas.width / 2;

    ctx.fillStyle = won ? "rgba(0, 30, 15, 0.9)" : "rgba(35, 0, 0, 0.9)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.textAlign = "center";
    ctx.fillStyle = color;
    ctx.font = "bold 56px Arial";
    ctx.fillText(won ? "YOU WIN!" : "GAME OVER", middle, 170);

    ctx.fillStyle = "#ffffff";
    ctx.font = "20px Arial";
    ctx.fillText(endReason, middle, 215);
    ctx.fillText("Time survived: " + formatTime(SURVIVE_FRAMES - timeLeft), middle, 250);
    ctx.fillText("Health left: " + player.health, middle, 280);

    ctx.fillStyle = color;
    ctx.font = "bold 20px Arial";
    ctx.fillText("Press R to play again", middle, 340);
    ctx.textAlign = "left";
}

// ==========================================
// GAME LOOP
// ==========================================

// Updates run 60 times a second on every screen, including 120Hz+ ones
const STEP = 1000 / 60;
let lastTime = performance.now();
let lag = 0;

function update() {
    if (gameState !== "playing") return;

    if (messageTimer > 0) messageTimer--;

    updatePlayer();
    updateZombies();
    checkZombieHits();

    // TIMER: only counts if the player is still alive and playing
    if (gameState === "playing") {
        timeLeft--;

        if (timeLeft <= 0) {
            gameState = "won";
            endReason = "You survived until rescue arrived";
        }
    }
}

function gameLoop(now) {

    lag += Math.min(now - lastTime, 250);
    lastTime = now;

    while (lag >= STEP) {
        update();
        lag -= STEP;
    }

    drawBackground();
    drawHidingSpots();
    drawExit();
    drawCrates();
    drawZombies();
    drawPlayer();
    drawHUD();
    drawEndScreen();

    requestAnimationFrame(gameLoop);
}

// START GAME
resetGame();
requestAnimationFrame(gameLoop);