const express = require('express')
const app = express()
app.use(express.json())
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const {open} = require('sqlite')
const sqlite3 = require('sqlite3')
const path = require('path')

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

const initializeDBAndServer = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
    app.listen(3000, () => {
      console.log('Server is currently running on http://localhost:3000')
    })
  } catch (e) {
    console.log(`DB Error: ${e.message}`)
  }
}

initializeDBAndServer()

const authenticateToken = async (req, res, next) => {
  let jwtToken
  const authHeader = req.headers['authorization']
  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }
  if (jwtToken === undefined) {
    res.status(401).send('Invalid JWT Token')
  } else {
    jwt.verify(jwtToken, 'MY_SECRET_TOKEN', async (error, payload) => {
      if (error) {
        res.status(401).send('Invalid JWT Token')
      } else {
        req.username = payload.username
        next()
      }
    })
  }
}

//REGISTER a user
app.post('/register', async (req, res) => {
  const {username, password, name, gender} = req.body
  const getUserQuery = `SELECT * FROM user WHERE username='${username}';`
  const user = await db.get(getUserQuery)
  if (user !== undefined) {
    res.status(400).send('User already exists')
  } else {
    if (password.length < 6) {
      res.status(400).send('Password is too short')
    } else {
      const hashedPassword = await bcrypt.hash(password, 10)
      const createUserQuery = `INSERT INTO user(name,username,password,gender)
      VALUES(
        '${name}',
        '${username}',
        '${hashedPassword}',
        '${gender}'
      );`
      await db.run(createUserQuery)
      res.status(200).send('User created successfully')
    }
  }
})

//LOGIN a user
app.post('/login', async (req, res) => {
  const {username, password} = req.body
  const getUserQuery = `SELECT * FROM user WHERE username='${username}';`
  const user = await db.get(getUserQuery)
  if (user === undefined) {
    res.status(400).send('Invalid user')
  } else {
    const isPasswdMatch = await bcrypt.compare(password, user.password)
    if (isPasswdMatch) {
      const payload = {
        username: username,
      }
      const jwtToken = jwt.sign(payload, 'MY_SECRET_TOKEN')
      res.send({jwtToken})
    } else {
      res.status(400).send('Invalid password')
    }
  }
})

//GET user tweet and feed
app.get('/user/tweets/feed', authenticateToken, async (req, res) => {
  const {username} = req
  const getUserFeed = `
  SELECT * FROM user
  INNER JOIN (SELECT * 
  FROM tweet as t 
  INNER JOIN (
      SELECT f.following_user_id
      FROM user as u 
      INNER JOIN follower as f ON u.user_id = f.follower_user_id 
      WHERE u.username = '${username}'
  ) as ft ON t.user_id = ft.following_user_id) as tt 
  ON user.user_id=tt.following_user_id
  ORDER BY tt.date_time DESC
  LIMIT 4 OFFSET 0;`
  const tweets = await db.all(getUserFeed)
  const ans = tweet => {
    return {
      username: tweet.username,
      tweet: tweet.tweet,
      dateTime: tweet.date_time,
    }
  }
  res.send(tweets.map(tweet => ans(tweet)))
})

//GET details of user following
app.get('/user/following', authenticateToken, async (req, res) => {
  const {username} = req
  const getFollowingQuery = `
  SELECT user.name FROM user
  INNER JOIN
  (SELECT f.following_user_id FROM user as u
  INNER JOIN follower as f
  ON u.user_id=f.follower_user_id
  WHERE u.username='${username}') as uf
  ON user.user_id = uf.following_user_id;`
  const followings = await db.all(getFollowingQuery)
  const ans = following => {
    return {
      name: following.name,
    }
  }
  res.status(200).send(followings.map(following => ans(following)))
})

//GET details of user followers
app.get('/user/followers', authenticateToken, async (req, res) => {
  const {username} = req
  const getFollowerQuery = `
  SELECT user.name FROM user
  INNER JOIN
  (SELECT f.follower_user_id FROM user as u
  INNER JOIN follower as f
  ON u.user_id=f.following_user_id
  WHERE u.username='${username}') as uf
  ON user.user_id = uf.follower_user_id;`
  const followers = await db.all(getFollowerQuery)
  const ans = follower => {
    return {
      name: follower.name,
    }
  }
  res.status(200).send(followers.map(follower => ans(follower)))
})

//GET tweets and their stats of user folloing
app.get('/tweets/:tweetId', authenticateToken, async (req, res) => {
  const {username} = req
  const {tweetId} = req.params
  const getTweetStatsQuery = `
  SELECT
    t.tweet,
    COUNT(l.like_id) AS likes,
    COUNT(r.reply_id) AS replies,
    t.date_time AS dateTime
  FROM
    tweet t
  LEFT JOIN like l ON t.tweet_id = l.tweet_id
  LEFT JOIN reply r ON t.tweet_id = r.tweet_id
  INNER JOIN follower f ON t.user_id = f.following_user_id
  INNER JOIN user u ON f.follower_user_id = u.user_id
  WHERE
    u.username = '${username}'
    AND t.tweet_id = ${tweetId}
  GROUP BY
    t.tweet, t.date_time;`
  const stat = await db.get(getTweetStatsQuery)
  const ans = stat => {
    return {
      tweet: stat.tweet,
      likes: stat.likes,
      replies: stat.replies,
      dateTime: stat.dateTime,
    }
  }
  if (!stat) {
    res.status(401).send('Invalid Request')
  } else {
    res.status(200).send(ans(stat))
  }
})

//GET likes of a tweet
app.get('/tweets/:tweetId/likes', authenticateToken, async (req, res) => {
  const {username} = req
  const {tweetId} = req.params
  const getTweetLikesQuery = `
  SELECT u.username
  FROM user u
  INNER JOIN like l ON u.user_id = l.user_id
  INNER JOIN tweet t ON l.tweet_id = t.tweet_id
  INNER JOIN follower f ON t.user_id = f.following_user_id
  WHERE f.follower_user_id = (
    SELECT user_id
    FROM user
    WHERE username = '${username}'
  )
  AND t.tweet_id = ${tweetId};`
  const names = await db.all(getTweetLikesQuery)
  if (!names) {
    res.status(401).send('Invalid Request')
  } else {
    const namesArray = names.map(name => name.username)
    res.status(200).send({likes: namesArray})
  }
})

//GET replies of a tweet
app.get('/tweets/:tweetId/replies', authenticateToken, async (req, res) => {
  const {username} = req
  const {tweetId} = req.params
  const getRepliesQuery = `
  SELECT u.name,r.reply
  FROM user u INNER JOIN reply r ON r.user_id=u.user_id
  INNER JOIN tweet t ON r.tweet_id=t.tweet_id
  INNER JOIN follower f ON t.user_id=f.following_user_id
  WHERE f.follower_user_id=(
    SELECT user_id
    FROM user
    WHERE username='${username}'
  ) AND t.tweet_id=${tweetId};`
  const replies = await db.all(getRepliesQuery)
  if (replies.length === 0) {
    res.status(401).send('Invalid Request')
  } else {
    const repliesArray = replies.map(reply => reply)
    res.status(200).send({replies: repliesArray})
  }
})

//GET al the tweets of a user
app.get('/user/tweets', authenticateToken, async (req, res) => {
  const {username} = req
  const getTweets = `
    SELECT
      t.tweet_id,
      t.tweet,
      COUNT(l.like_id) AS likes,
      COUNT(r.reply_id) AS replies,
      t.date_time AS dateTime
    FROM
      tweet t
    LEFT JOIN like l ON t.tweet_id = l.tweet_id
    LEFT JOIN reply r ON t.tweet_id = r.tweet_id
    INNER JOIN user u ON t.user_id = u.user_id
    WHERE
      u.username = '${username}'
    GROUP BY
      t.tweet_id, t.date_time
    ORDER BY t.date_time DESC;
  `

  const tweets = await db.all(getTweets)

  const formattedTweets = tweets.map(tweet => ({
    tweet: tweet.tweet,
    likes: tweet.likes,
    replies: tweet.replies,
    dateTime: tweet.dateTime,
  }))

  res.status(200).json(formattedTweets)
})

//CREATE user tweet
app.post('/user/tweets', authenticateToken, async (req, res) => {
  const {username} = req
  const {tweet} = req.body
  const getUserId = `SELECT user_id FROM user where username='${username}';`
  const userDetails = await db.get(getUserId)
  const insertQUery = `
  INSERT INTO tweet(tweet,user_id) VALUES(
    '${tweet}',
    ${userDetails.user_id}
  );`
  await db.run(insertQUery)
  res.status(200).send('Created a Tweet')
})

//DELETE tweet
app.delete('/tweets/:tweetId', authenticateToken, async (req, res) => {
  const {username} = req
  const {tweetId} = req.params
  const numericTweetId = parseInt(tweetId, 10)
  const isTweetValid = `SELECT distinct tweet_id FROM tweet INNER JOIN user WHERE tweet.user_id=(
    SELECT user_id FROM user WHERE username='${username}'
  );`
  const tweetIds = await db.all(isTweetValid)
  const tweetArray = tweetIds.map(tweet => tweet.tweet_id)
  if (tweetArray.includes(numericTweetId)) {
    const deleteQuery = `
    DELETE FROM tweet WHERE tweet_id=${tweetId};`
    await db.run(deleteQuery)
    res.status(200).send('Tweet Removed')
  } else {
    res.status(401).send('Invalid Request')
  }
})

module.exports = app
