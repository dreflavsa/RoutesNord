const roads = require("../data/roads");
const cities = require("../data/cities");

const getRoads = (req, res) => {
    const roadsWithCities = roads.map((road) => {
        const fromCity = cities.find(
            (city) => city.id === road.fromCityId
        );

        const toCity = cities.find(
            (city) => city.id === road.toCityId
        );

        return {
            ...road,
            fromCity: fromCity ? fromCity.name : null,
            toCity: toCity ? toCity.name : null
        };
    });

    res.status(200).json({
        success: true,
        count: roadsWithCities.length,
        roads: roadsWithCities
    });
};

module.exports = {
    getRoads
};
