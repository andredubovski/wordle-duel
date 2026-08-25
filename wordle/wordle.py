import random
import sys

# --- File Names ---
# These files must be in the same directory as the script.
# See README.md for instructions on downloading them.
SOLUTIONS_FILE = "solutions.txt"
GUESSES_FILE = "guesses.txt"

# --- Constants ---
WORD_LENGTH = 5
MAX_GUESSES = 6

# --- Feedback Symbols ---
GREEN = "🟩"
YELLOW = "🟨"
GRAY = "⬜"

def load_word_list(filename: str) -> set[str]:
    """
    Loads a word list from a specified file.
    Returns a set of uppercase words.
    """
    try:
        with open(filename, "r") as f:
            # Read words, strip whitespace, and convert to uppercase
            words = [line.strip().upper() for line in f]
            # Filter for words of the correct length
            valid_words = {
                word for word in words 
                if len(word) == WORD_LENGTH and word.isalpha()
            }
            if not valid_words:
                print(f"Error: No valid {WORD_LENGTH}-letter words found in {filename}.", file=sys.stderr)
                sys.exit(1)
            return valid_words
    except FileNotFoundError:
        print(f"Error: Word list file not found: '{filename}'", file=sys.stderr)
        print(f"Please download it and save it in the same directory as this script.", file=sys.stderr)
        print("See README.md for download links.", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"Error loading word list '{filename}': {e}", file=sys.stderr)
        sys.exit(1)

# --- Word Lists ---
# Load words from files.
# SECRET_WORDS is the list of possible answers.
# ALLOWED_GUESSES is the list of all valid guesses (includes answers).
SECRET_WORDS_LIST = list(load_word_list(SOLUTIONS_FILE))
ALLOWED_GUESSES = load_word_list(GUESSES_FILE).union(SECRET_WORDS_LIST)

def select_secret_word() -> str:
    """Selects a random secret word from the list."""
    return random.choice(SECRET_WORDS_LIST)


def get_user_guess() -> str:
    """
    Prompts the user for a guess and validates it.
    Returns the valid guess in uppercase.
    """
    while True:
        guess = input(f"Enter your {WORD_LENGTH}-letter guess: ").strip().upper()

        if len(guess) != WORD_LENGTH:
            print(f"Oops! Your guess must be {WORD_LENGTH} letters long.")
        elif guess not in ALLOWED_GUESSES:
            print("That's not a valid word. Please try again.")
        else:
            return guess


def evaluate_guess(guess: str, secret_word: str) -> list[str]:
    """
    Evaluates a guess against the secret word and returns feedback.
    Handles duplicate letters correctly.
    """
    feedback = [GRAY] * WORD_LENGTH
    secret_word_letters = list(secret_word)
    guess_letters = list(guess)

    # 1. First pass: Find all correct letters in correct positions (GREEN)
    for i in range(WORD_LENGTH):
        if guess_letters[i] == secret_word_letters[i]:
            feedback[i] = GREEN
            # "Use up" this letter so it can't be matched again
            secret_word_letters[i] = "_"
            guess_letters[i] = "_"

    # 2. Second pass: Find all correct letters in wrong positions (YELLOW)
    for i in range(WORD_LENGTH):
        if guess_letters[i] != "_":  # Skip letters already marked GREEN
            if guess_letters[i] in secret_word_letters:
                feedback[i] = YELLOW
                # "Use up" this letter in the secret word
                secret_word_letters[secret_word_letters.index(guess_letters[i])] = "_"

    return feedback


def display_results(board: list[list[str]], guesses: list[str]):
    """Prints the game board with all guesses and feedback."""
    print("\n--- Your Guesses ---")
    for i, guess in enumerate(guesses):
        feedback_line = " ".join(board[i])
        print(f"{guess}  {feedback_line}")
    print("--------------------\n")


def print_welcome():
    """Prints the welcome message and instructions."""
    print("=========================")
    print("   Welcome to Wordle CLI!  ")
    print("=========================")
    print(f"You have {MAX_GUESSES} tries to guess a {WORD_LENGTH}-letter word.")
    print(f"\nFeedback symbols:")
    print(f"  {GREEN} = Correct letter, correct position.")
    print(f"  {YELLOW} = Correct letter, wrong position.")
    print(f"  {GRAY} = Letter not in the word.")
    print("\nGood luck!\n")


def main_game_loop():
    """The main function to run the Wordle game."""
    secret_word = select_secret_word()
    board = []  # Will store feedback for each guess
    guesses = []  # Will store the guess strings
    turn = 1

    print_welcome()

    while turn <= MAX_GUESSES:
        print(f"--- Turn {turn}/{MAX_GUESSES} ---")
        guess = get_user_guess()
        guesses.append(guess)

        feedback = evaluate_guess(guess, secret_word)
        board.append(feedback)

        display_results(board, guesses)

        if guess == secret_word:
            print(f"Congratulations! You guessed the word '{secret_word}' in {turn} tries!")
            break
        
        turn += 1

    if turn > MAX_GUESSES:
        print(f"Sorry, you ran out of guesses. The word was '{secret_word}'.")


if __name__ == "__main__":
    main_game_loop()


