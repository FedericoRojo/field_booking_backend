import express from 'express'
import dotenv from 'dotenv'
import passport from 'passport'
import {configurePassport } from './config/passport'
import authRouter from './presentation/routes/authRouter';
import { openDbConnection, closeDbConnection } from './middlewares/db'
import { resolveTenant } from './middlewares/resolveTenant'

const app = express();
app.use(express.json());

app.use(resolveTenant);
app.use(openDbConnection);

app.use(passport.initialize());
configurePassport(passport);


app.use('/auth', authRouter);

app.use(closeDbConnection);

const PORT = process.env.PORT || 3000 
app.listen(PORT, () => console.log(`Listening on PORT: ${PORT}`))