const cities = require("../data/cities");

const getCities = (req, res) => {
    res.status(200).json({
        success: true,
        count: cities.length,
        cities: cities
    });
};

module.exports = {
    getCities
};
