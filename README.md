# The Library of Babel

A browser game set in Borges' library, which holds every possible book of 410 pages. Walk through its hexagonal rooms, read any book on the shelves, and search for the one that contains your text. You can also throw books down the shaft or burn them.

Play it at [thelibraryofbabel.pages.dev](https://thelibraryofbabel.pages.dev).

![The librarian in a hexagonal room of the library](docs/screenshot.webp)

![An open book, with the text of a search marked on the page](docs/book.webp)

## Run it

You need Node 20.19 or later and Yarn.

```
yarn install --ignore-engines
yarn build
yarn start
```

Then open `http://localhost:3000`.

## Credits

Based on [babel](https://github.com/tdjsnelling/babel) by Tom Snelling, which is based on the short story [The Library of Babel](https://en.wikipedia.org/wiki/The_Library_of_Babel) by Jorge Luis Borges.

The code is [GPL-3.0](LICENSE). The typeface is [IM Fell DW Pica](https://iginomarini.com/fell/) by Igino Marini, under the [SIL Open Font License](https://openfontlicense.org).
