-- Creates the separate database used by automated tests.
CREATE DATABASE IF NOT EXISTS ctrl_brew_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON ctrl_brew_test.* TO 'ctrl_brew'@'%';
